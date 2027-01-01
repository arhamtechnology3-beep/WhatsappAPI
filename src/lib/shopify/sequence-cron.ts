import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { engineSendTemplate } from '@/lib/automations/meta-send'
import { createShopifyDiscountCode } from '@/lib/shopify/discount-generator'
import {
  alignShopifyAutomations,
  sequenceStepSendDecision,
} from '@/lib/shopify/automation-bindings'
import { findOrCreateConversation } from '@/lib/inbox/find-or-create-conversation'
import { paidCartShouldNotNudge } from '@/lib/shopify/checkout-already-paid'
import {
  isMarketingHoldActive,
  sequenceTriggerIsMarketing,
  marketingHoldDeadline,
} from '@/lib/whatsapp/marketing-hold'
import { isStoreOwnerPhone } from '@/lib/shopify/owner-order-alert'
import { greetingFirstName } from '@/lib/whatsapp/greeting-name'
import {
  cartRecoveryExemptFromDailyCap,
  lastMarketingAttemptAt,
  marketingCooldownUntil,
} from '@/lib/whatsapp/marketing-frequency'
import {
  shouldStopBrowseDrip,
  shouldStopCartDrip,
  shouldStopInquiryDrip,
} from '@/lib/shopify/recovery-conversion'
import { enrollInquiryFollowups } from '@/lib/followups/inquiry-followup'
import { enrollOfferUnlockBacklog } from '@/lib/followups/offer-unlock-followup'
import { sendNoPurchaseClosers } from '@/lib/followups/no-purchase-closer'
import { shouldRunThrottled } from '@/lib/cron/throttle'
import {
  clampToIstSendWindow,
  shouldClampWelcomeFollowup,
  shouldDeferOutsideIstWindow,
} from '@/lib/shopify/send-window'

/** Inbox inquiry + unlock backlog scans; once per 2h matches hPanel cron. */
const INQUIRY_ENROLL_INTERVAL_MS = 2 * 60 * 60 * 1000
const OFFER_UNLOCK_ENROLL_INTERVAL_MS = 2 * 60 * 60 * 1000
import {
  duplicateTrackingIdsToStop,
  metadataWithSentStep,
  stepAlreadySent,
} from '@/lib/shopify/sequence-dedupe'
import {
  CART_STEP3_NO_CODE_TEMPLATE,
  COLLECTION_ALL_PRODUCTS_PATH,
  isCodedCartStep3Template,
  isNoPurchaseCloserTemplate,
  recipeByName,
  storefrontBaseUrl,
} from '@/lib/shopify/whatsapp-template-library'
import { toCustomerStoreUrl } from '@/lib/shopify/storefront-url'

async function isTemplateApproved(
  supabase: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  name: string,
): Promise<boolean> {
  const { data } = await supabase
    .from('message_templates')
    .select('status')
    .eq('account_id', accountId)
    .eq('name', name)
    .limit(1)
    .maybeSingle()
  return String(data?.status || '').toUpperCase() === 'APPROVED'
}

export async function runShopifySequenceCron() {
  const supabase = supabaseAdmin()
  const now = new Date().toISOString()

  let sequencesProcessed = 0
  let messagesSent = 0
  let waitingApproval = 0
  let deferredIstWindow = 0
  let stoppedNoConsent = 0
  let inquiryEnroll: { scanned: number; enrolled: number; skipped: number } | null =
    null
  let offerUnlockEnroll: { scanned: number; enrolled: number; skipped: number } | null =
    null
  let closerSend: { scanned: number; sent: number; skipped: number } | null = null

  try {
    // 0) Keep drip step approval in sync with message_templates status.
    // After a template wipe/reinstall, steps stay on not_submitted until
    // this runs — otherwise every due tracking hits "wait" forever.
    try {
      const { data: activeSeqs } = await supabase
        .from('shopify_automation_sequences')
        .select('account_id')
        .eq('is_active', true)
      const accountIds = [
        ...new Set((activeSeqs ?? []).map((s) => s.account_id).filter(Boolean)),
      ] as string[]
      for (const accountId of accountIds) {
        await alignShopifyAutomations(supabase, accountId)
      }
    } catch (alignErr) {
      console.error(
        '[shopify-sequence-cron] align approvals failed:',
        alignErr instanceof Error ? alignErr.message : alignErr,
      )
    }

    // 1) Enroll inbox inquirers who never purchased (tight 2-day drip)
    try {
      if (shouldRunThrottled('inquiry_enroll', INQUIRY_ENROLL_INTERVAL_MS)) {
        inquiryEnroll = await enrollInquiryFollowups(supabase)
      } else {
        inquiryEnroll = { scanned: 0, enrolled: 0, skipped: 0 }
      }
    } catch (enrollErr) {
      console.error('[shopify-sequence-cron] inquiry enroll failed:', enrollErr)
      inquiryEnroll = { scanned: 0, enrolled: 0, skipped: 0 }
    }

    // 1b) Backfill website DP10 / unlock claims who never purchased
    try {
      if (shouldRunThrottled('offer_unlock_enroll', OFFER_UNLOCK_ENROLL_INTERVAL_MS)) {
        offerUnlockEnroll = await enrollOfferUnlockBacklog(supabase)
      } else {
        offerUnlockEnroll = { scanned: 0, enrolled: 0, skipped: 0 }
      }
    } catch (enrollErr) {
      console.error('[shopify-sequence-cron] offer unlock enroll failed:', enrollErr)
      offerUnlockEnroll = { scanned: 0, enrolled: 0, skipped: 0 }
    }

    // 1c) Finished nudges with no purchase get the DF10 offer, then the combo.
    try {
      closerSend = await sendNoPurchaseClosers(supabase)
    } catch (closerErr) {
      console.error('[shopify-sequence-cron] no-purchase closer send failed:', closerErr)
      closerSend = { scanned: 0, sent: 0, skipped: 0 }
    }

    // 2) Find all active in-flight sequences where next_send_at is due
    const { data: trackings } = await supabase
      .from('shopify_recovery_tracking')
      .select(`
        *,
        contacts(name, phone, marketing_opt_in, whatsapp_marketing_opt_in, marketing_hold_until),
        shopify_automation_sequences(id, trigger_type, is_active)
      `)
      .eq('status', 'in_progress')
      .lte('next_send_at', now)
      .order('created_at', { ascending: true })

    if (trackings && trackings.length > 0) {
      const extraIds = duplicateTrackingIdsToStop(
        trackings.map((t: any) => ({
          id: t.id,
          contact_id: t.contact_id,
          sequence_id: t.sequence_id,
          created_at: t.created_at,
        })),
      )
      if (extraIds.length > 0) {
        await supabase
          .from('shopify_recovery_tracking')
          .update({ status: 'stopped', updated_at: new Date().toISOString() })
          .in('id', extraIds)
      }

      for (const tracking of trackings) {
        if (extraIds.includes(tracking.id)) continue

        const contact: any = tracking.contacts
        const sequence: any = tracking.shopify_automation_sequences

        if (!sequence || !sequence.is_active) {
          // If the sequence itself is deactivated, mark completed and skip
          await supabase
            .from('shopify_recovery_tracking')
            .update({ status: 'completed', updated_at: new Date().toISOString() })
            .eq('id', tracking.id)
          continue
        }

        // 3) CONVERSION CHECK — cart drips follow the linked checkout only
        let isConverted = false
        const triggerType = sequence.trigger_type as string

        if (triggerType === 'cart_abandoned' && tracking.shopify_checkout_id) {
          const { data: checkout } = await supabase
            .from('shopify_checkouts')
            .select('id, status, cart_token, abandoned_checkout_url, line_items, created_at')
            .eq('id', tracking.shopify_checkout_id)
            .maybeSingle()
          isConverted =
            shouldStopCartDrip(checkout?.status) ||
            (!!checkout &&
              (await paidCartShouldNotNudge(supabase, {
                contactId: tracking.contact_id,
                selfId: checkout.id,
                cartToken: checkout.cart_token,
                abandonedUrl: checkout.abandoned_checkout_url,
                lineItems: checkout.line_items,
                checkoutStartedAt: checkout.created_at,
              })))
        } else if (triggerType === 'browse_abandoned') {
          const [{ data: laterCheckout }, { data: laterOrder }] = await Promise.all([
            supabase
              .from('shopify_checkouts')
              .select('id')
              .eq('contact_id', tracking.contact_id)
              .gte('created_at', tracking.created_at)
              .limit(1)
              .maybeSingle(),
            supabase
              .from('shopify_orders')
              .select('id')
              .eq('contact_id', tracking.contact_id)
              .gte('created_at', tracking.created_at)
              .limit(1)
              .maybeSingle(),
          ])
          isConverted = shouldStopBrowseDrip({
            addedToCartAfterStart: !!laterCheckout,
            orderedAfterStart: !!laterOrder,
          })
        } else if (triggerType === 'shopify_customer_created') {
          const { data: laterOrder } = await supabase
            .from('shopify_orders')
            .select('id')
            .eq('contact_id', tracking.contact_id)
            .gte('created_at', tracking.created_at)
            .limit(1)
            .maybeSingle()
          isConverted = !!laterOrder
        } else if (
          triggerType === 'inquiry_no_purchase' ||
          triggerType === 'offer_unlock_no_purchase'
        ) {
          const { data: anyOrder } = await supabase
            .from('shopify_orders')
            .select('id')
            .eq('contact_id', tracking.contact_id)
            .limit(1)
            .maybeSingle()
          isConverted = shouldStopInquiryDrip(!!anyOrder)
        }

        if (isConverted) {
          // Mark checkout as recovered if linked
          if (tracking.shopify_checkout_id) {
            await supabase
              .from('shopify_checkouts')
              .update({ status: 'recovered', updated_at: new Date().toISOString() })
              .eq('id', tracking.shopify_checkout_id)
          }

          // Mark sequence as converted and halt
          await supabase
            .from('shopify_recovery_tracking')
            .update({ status: 'converted', updated_at: new Date().toISOString() })
            .eq('id', tracking.id)

          sequencesProcessed++
          continue
        }

        // 4) LOAD RULE STEP DEFINITIONS
        const { data: step } = await supabase
          .from('shopify_automation_sequence_steps')
          .select('*')
          .eq('sequence_id', sequence.id)
          .eq('step_order', tracking.current_step)
          .maybeSingle()

        const sendDecision = sequenceStepSendDecision(step)
        if (sendDecision === 'wait') {
          waitingApproval++
          continue
        }
        if (sendDecision === 'skip') {
          await advanceOrComplete(supabase, tracking, sequence.id, null)
          continue
        }
        if (!step) continue

        if (isNoPurchaseCloserTemplate(step.template_name)) {
          const { data: anyOrder } = await supabase
            .from('shopify_orders')
            .select('id')
            .eq('contact_id', tracking.contact_id)
            .limit(1)
            .maybeSingle()
          if (anyOrder) {
            await supabase
              .from('shopify_recovery_tracking')
              .update({ status: 'converted', updated_at: new Date().toISOString() })
              .eq('id', tracking.id)
            sequencesProcessed++
            continue
          }
        }

        if (
          shouldClampWelcomeFollowup({
            triggerType,
            currentStep: tracking.current_step,
          })
        ) {
          // Once-daily cron at 00:00 UTC used to defer to 09:30 IST and
          // never fire again the same day — follow-ups looked "broken".
          const windowDecision = shouldDeferOutsideIstWindow(new Date())
          if (windowDecision.defer) {
            deferredIstWindow++
            await supabase
              .from('shopify_recovery_tracking')
              .update({
                next_send_at: windowDecision.nextAt.toISOString(),
                updated_at: new Date().toISOString(),
              })
              .eq('id', tracking.id)
              .eq('status', 'in_progress')
            continue
          }
        }

        if (sequenceTriggerIsMarketing(triggerType) && isStoreOwnerPhone(contact?.phone)) {
          await supabase
            .from('shopify_recovery_tracking')
            .update({ status: 'stopped', updated_at: new Date().toISOString() })
            .eq('id', tracking.id)
          continue
        }

        if (
          sequenceTriggerIsMarketing(triggerType) &&
          isMarketingHoldActive(contact?.marketing_hold_until)
        ) {
          await supabase
            .from('shopify_recovery_tracking')
            .update({
              next_send_at: contact.marketing_hold_until,
              updated_at: new Date().toISOString(),
            })
            .eq('id', tracking.id)
            .eq('status', 'in_progress')
          continue
        }

        // Inquiry / browse / welcome: 1 marketing template per 24h.
        // Abandoned-cart recovery stays tight (20m / 3h / 24h).
        if (
          sequenceTriggerIsMarketing(triggerType) &&
          !cartRecoveryExemptFromDailyCap(triggerType)
        ) {
          const lastMarketing = await lastMarketingAttemptAt(supabase, tracking.contact_id)
          const coolUntil = lastMarketing
            ? marketingCooldownUntil(lastMarketing)
            : null
          if (coolUntil) {
            await supabase
              .from('shopify_recovery_tracking')
              .update({
                next_send_at: coolUntil,
                updated_at: new Date().toISOString(),
              })
              .eq('id', tracking.id)
              .eq('status', 'in_progress')
            continue
          }
        }

        const claimedAt = new Date().toISOString()
        const lockUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString()
        const { data: claimed } = await supabase
          .from('shopify_recovery_tracking')
          .update({
            next_send_at: lockUntil,
            updated_at: claimedAt,
          })
          .eq('id', tracking.id)
          .eq('status', 'in_progress')
          .eq('current_step', tracking.current_step)
          .lte('next_send_at', now)
          .select('id')
          .maybeSingle()
        if (!claimed) continue

        const alreadySentThisStep = stepAlreadySent(tracking.metadata, tracking.current_step)
        if (alreadySentThisStep) {
          await advanceOrComplete(supabase, tracking, sequence.id, tracking.discount_code)
          sequencesProcessed++
          continue
        }

        // 5) COMPLIANCE: OPT-IN CHECK
        // Step 1 cart abandoned reminder is transactional (uses 24h window), but Step 2, 3, and all browse reminders require marketing opt-in consent
        const requiresOptIn =
          tracking.current_step > 1 ||
          sequence.trigger_type === 'browse_abandoned' ||
          sequence.trigger_type === 'shopify_customer_created' ||
          sequence.trigger_type === 'inquiry_no_purchase' ||
          sequence.trigger_type === 'offer_unlock_no_purchase'
        const hasConsent = !!(contact?.whatsapp_marketing_opt_in || contact?.marketing_opt_in)
        if (requiresOptIn && !hasConsent) {
          // Stop tracking sequence immediately if contact did not opt in
          stoppedNoConsent++
          await supabase
            .from('shopify_recovery_tracking')
            .update({ status: 'stopped', updated_at: new Date().toISOString() })
            .eq('id', tracking.id)
          continue
        }

        // 6) DATA GATHERING & VARIABLE MAPPING
        let productName = 'items'
        let totalPrice = '0.00'
        let checkoutUrl = ''
        let productUrl = ''

        if (sequence.trigger_type === 'cart_abandoned' && tracking.shopify_checkout_id) {
          const { data: checkout } = await supabase
            .from('shopify_checkouts')
            .select('*')
            .eq('id', tracking.shopify_checkout_id)
            .single()

          if (checkout) {
            const lineItems = (checkout.line_items as any[]) || []
            productName = lineItems[0]?.title || 'items in your cart'
            totalPrice = parseFloat(checkout.total_price || '0').toFixed(2)
            checkoutUrl = checkout.abandoned_checkout_url || ''
          }
        } else if (sequence.trigger_type === 'browse_abandoned') {
          const meta = tracking.metadata || {}
          productName = meta.product_title || 'product'
          totalPrice = parseFloat(meta.price || '0').toFixed(2)
          productUrl = meta.product_url || ''
        } else if (
          sequence.trigger_type === 'inquiry_no_purchase' ||
          sequence.trigger_type === 'offer_unlock_no_purchase'
        ) {
          const meta = tracking.metadata || {}
          productName = meta.product_title || 'handmade pickles'
          productUrl =
            meta.product_url ||
            toCustomerStoreUrl(
              null,
              `${storefrontBaseUrl()}/${COLLECTION_ALL_PRODUCTS_PATH}`,
            )
        }

        // Step 3 drops the coupon code once the no-code template is approved;
        // the 10% / free-shipping offer is auto-applied at checkout.
        let templateName: string = step.template_name
        const noCodeStep3 =
          sequence.trigger_type === 'cart_abandoned' &&
          isCodedCartStep3Template(templateName) &&
          (await isTemplateApproved(supabase, tracking.account_id, CART_STEP3_NO_CODE_TEMPLATE))
        if (noCodeStep3) templateName = CART_STEP3_NO_CODE_TEMPLATE

        // Generate dynamic discount code if this is the final step
        let discountCode = tracking.discount_code
        if (tracking.current_step === 3 && sequence.trigger_type === 'cart_abandoned' && !discountCode && !noCodeStep3) {
          const storeDomain = process.env.SHOPIFY_STORE_DOMAIN || process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN || ''
          const token = process.env.SHOPIFY_ADMIN_API_TOKEN || ''
          discountCode = await createShopifyDiscountCode(storeDomain, token)
        }

        // Map template variables
        const customerName = greetingFirstName(contact?.name, contact?.phone)
        const storeName = process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN || 'Our Store'

        const mapping: string[] = noCodeStep3
          ? ['customer_name', 'product_name']
          : step.template_variable_mapping || []
        let templateParams = mapping.map((variableName) => {
          if (variableName === 'customer_name') return customerName
          if (variableName === 'product_name') return productName
          if (variableName === 'store_name') return storeName
          if (variableName === 'total_price') return totalPrice
          if (variableName === 'checkout_url') return checkoutUrl
          if (variableName === 'product_url') return productUrl
          if (variableName === 'discount_code') return discountCode || 'WELCOME10'
          return ''
        })

        // Guard: if mapping is empty/misconfigured but we have real data,
        // auto-fill params based on template name to prevent #132000 from Meta.
        if (templateParams.length === 0) {
          const tn = step.template_name || ''
          const numPrice = Number(totalPrice || 0)
          let dynamicOffer = '🎁 Get 10% OFF on orders above ₹749 + Free Shipping on ₹599+!'
          if (numPrice >= 749) {
            dynamicOffer = '🎉 10% Discount & FREE Shipping auto-applied at checkout!'
          } else if (numPrice >= 599) {
            dynamicOffer = '🚚 FREE Shipping auto-applied at checkout! (Add items worth ₹' + (749 - numPrice) + ' for 10% OFF)'
          } else if (numPrice > 0) {
            dynamicOffer = '✨ Add items worth ₹' + (599 - numPrice) + ' to get FREE Shipping & ₹' + (749 - numPrice) + ' for 10% OFF!'
          }

          if (tn === 'wacrm_cart_abandoned_v3') {
            templateParams = [customerName, productName, dynamicOffer]
          } else if (tn.includes('cart_reminder_step3')) {
            templateParams = [customerName, productName, discountCode || 'WELCOME10']
          } else if (tn.includes('cart_abandoned') || tn.includes('cart_reminder_step2')) {
            templateParams = [customerName, productName]
          } else if (
            tn.includes('festival_broadcast') ||
            tn.includes('shop_now_followup') ||
            tn.includes('visit_nudge')
          ) {
            templateParams = [customerName]
          } else if (tn.includes('browse_abandoned')) {
            templateParams = [customerName, productName]
          } else if (isNoPurchaseCloserTemplate(tn)) {
            templateParams = [customerName]
          }
          if (templateParams.length > 0) {
            console.warn(
              `[sequence-cron] step ${step.id} has empty template_variable_mapping for "${tn}" — ` +
              `using auto-built fallback params: ${JSON.stringify(templateParams)}`
            )
          }
        }

        // Fetch account context to resolve owner user ID
        const { data: account } = await supabase
          .from('accounts')
          .select('owner_user_id')
          .eq('id', tracking.account_id)
          .single()

        const ownerUserId = account?.owner_user_id || tracking.account_id

        // Resolve conversation
        const conv = await findOrCreateConversation(supabase, {
          accountId: tracking.account_id,
          userId: ownerUserId,
          contactId: tracking.contact_id,
        })

        if (conv) {
          try {
            await engineSendTemplate({
              accountId: tracking.account_id,
              userId: ownerUserId,
              conversationId: conv.id,
              contactId: tracking.contact_id,
              templateName,
              params: templateParams,
              headerMediaUrl: isNoPurchaseCloserTemplate(templateName)
                ? recipeByName(templateName)?.header_media_url
                : undefined,
              buttonUrls: {
                checkout_url: checkoutUrl || undefined,
                product_url: productUrl || undefined,
              },
            })
            messagesSent++
          } catch (sendErr) {
            const message = sendErr instanceof Error ? sendErr.message : String(sendErr)
            console.error('[shopify-sequence-cron] send failed, will retry next run:', sendErr)
            const holdHit = /marketing hold|#131049|#131048|#131056/.test(message)
            const retryAt = holdHit ? marketingHoldDeadline() : claimedAt
            if (holdHit && tracking.contact_id) {
              await supabase
                .from('contacts')
                .update({
                  marketing_hold_until: retryAt,
                  updated_at: new Date().toISOString(),
                })
                .eq('id', tracking.contact_id)
            }
            await supabase
              .from('shopify_recovery_tracking')
              .update({ next_send_at: retryAt, updated_at: new Date().toISOString() })
              .eq('id', tracking.id)
              .eq('status', 'in_progress')
              .eq('current_step', tracking.current_step)
            continue
          }
        } else {
          console.error('[shopify-sequence-cron] no conversation for tracking', tracking.id)
          await supabase
            .from('shopify_recovery_tracking')
            .update({ next_send_at: claimedAt, updated_at: new Date().toISOString() })
            .eq('id', tracking.id)
            .eq('status', 'in_progress')
            .eq('current_step', tracking.current_step)
          continue
        }

        tracking.metadata = metadataWithSentStep(tracking.metadata, tracking.current_step)
        await advanceOrComplete(supabase, tracking, sequence.id, discountCode)
        sequencesProcessed++
      }
    }

    return NextResponse.json({
      success: true,
      sequencesProcessed,
      messagesSent,
      waitingApproval,
      deferredIstWindow,
      stoppedNoConsent,
      due: trackings?.length ?? 0,
      inquiryEnroll,
      offerUnlockEnroll,
      closerSend,
      hint:
        waitingApproval > 0
          ? 'Drip steps waiting on Meta-approved templates — Install Shopify recipes + Sync from Meta, then ensure status APPROVED.'
          : undefined,
    })
  } catch (err: any) {
    console.error('[shopify-sequence-cron] internal error:', err)
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 })
  }
}

async function advanceOrComplete(
  supabase: any,
  tracking: any,
  sequenceId: string,
  discountCode: string | null
) {
  const nextStepOrder = tracking.current_step + 1

  // Look for next step in sequence
  const { data: nextStep } = await supabase
    .from('shopify_automation_sequence_steps')
    .select('delay_minutes_from_previous_step')
    .eq('sequence_id', sequenceId)
    .eq('step_order', nextStepOrder)
    .eq('is_active', true)
    .maybeSingle()

  if (nextStep) {
    let nextSendAt = new Date(
      Date.now() + (nextStep.delay_minutes_from_previous_step || 0) * 60000,
    )
    const { data: seqRow } = await supabase
      .from('shopify_automation_sequences')
      .select('trigger_type')
      .eq('id', sequenceId)
      .maybeSingle()
    if (
      shouldClampWelcomeFollowup({
        triggerType: seqRow?.trigger_type || '',
        currentStep: nextStepOrder,
      })
    ) {
      nextSendAt = clampToIstSendWindow(nextSendAt)
    }
    await supabase
      .from('shopify_recovery_tracking')
      .update({
        current_step: nextStepOrder,
        next_send_at: nextSendAt.toISOString(),
        discount_code: discountCode,
        metadata: tracking.metadata || {},
        updated_at: new Date().toISOString(),
      })
      .eq('id', tracking.id)
  } else {
    // Complete sequence
    await supabase
      .from('shopify_recovery_tracking')
      .update({
        status: 'completed',
        discount_code: discountCode,
        metadata: tracking.metadata || {},
        updated_at: new Date().toISOString(),
      })
      .eq('id', tracking.id)
  }
}
