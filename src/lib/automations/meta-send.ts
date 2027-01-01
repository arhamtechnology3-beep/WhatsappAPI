import { sendTextMessage, sendTemplateMessage } from '@/lib/whatsapp/meta-api'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  sanitizePhoneForMeta,
  isValidE164,
  phoneVariants,
  isRecipientNotAllowedError,
  isUndeliverableRecipientError,
  hasWhatsAppPhone,
} from '@/lib/whatsapp/phone-utils'
import { supabaseAdmin } from './admin-client'
import {
  buildRecipeButtonParams,
  buildTemplateCustomerView,
  defaultHeaderImageUrl,
  isOrderTemplateName,
  recipeByName,
  recipeToDraftInsert,
  resolveHeaderMediaUrl,
} from '@/lib/shopify/whatsapp-template-library'
import {
  resolveContactShopifyHeaderImage,
  resolveOrderHeaderImage,
} from '@/lib/shopify/product-image'
import { toCustomerStoreUrl } from '@/lib/shopify/storefront-url'
import { renderTemplateBody } from '@/lib/whatsapp/render-template-body'
import {
  isMarketingHoldActive,
  isMarketingTemplateName,
} from '@/lib/whatsapp/marketing-hold'
import { isStoreOwnerPhone } from '@/lib/shopify/owner-order-alert'
import { sanitizeGreetingParam } from '@/lib/whatsapp/greeting-name'

// ------------------------------------------------------------
// Automation-side Meta sender.
//
// Mirrors the logic in src/app/api/whatsapp/send/route.ts but uses
// the service-role client (engine has no cookies) and accepts the
// user / conversation / contact identifiers the engine already has
// on hand. Kept here (rather than refactoring the user-facing send
// route) to avoid risk to the working manual-send path — they can
// converge in a later refactor.
// ------------------------------------------------------------

interface SendTextArgs {
  /** Account-level tenancy key. Drives contact + whatsapp_config
   *  lookups so an automation authored by user A still sends through
   *  the WhatsApp number user B saved on the same account. */
  accountId: string
  /** Original author of the automation/flow — used for INSERT audit
   *  columns (messages.sender_id-ish) and for resolving the agent's
   *  identity in logs. Not consulted for tenancy. */
  userId: string
  conversationId: string
  contactId: string
  text: string
}

interface SendTemplateArgs {
  accountId: string
  userId: string
  conversationId: string
  contactId: string
  templateName: string
  language?: string
  params?: string[]
  buttonUrls?: {
    checkout_url?: string
    product_url?: string
    tracking_url?: string
    followup_token?: string
  }
  /** Fixed image header for this send, used instead of the contact's product image. */
  headerMediaUrl?: string
  /** Prefer this over contacts.phone when the job already resolved a number. */
  toPhone?: string
  /** Order the message is about — picks that order's product for the header image. */
  shopifyOrderId?: string | null
}

export async function engineSendText(args: SendTextArgs): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'text' })
}

export async function engineSendTemplate(
  args: SendTemplateArgs,
): Promise<{ whatsapp_message_id: string }> {
  return sendViaMeta({ ...args, kind: 'template' })
}

type SendInput =
  | (SendTextArgs & { kind: 'text' })
  | (SendTemplateArgs & { kind: 'template' })

async function sendViaMeta(input: SendInput): Promise<{ whatsapp_message_id: string }> {
  const db = supabaseAdmin()

  // Scope the contact + config lookups by account_id, not user_id.
  // The engine uses the service-role client (bypassing RLS); without
  // this filter, an authenticated user could fire their own
  // automations against another tenant's contact UUID and send via
  // their own WhatsApp config to that contact's phone. The 017
  // migration moved both tables to account-scoped tenancy, so the
  // check is the same defense-in-depth as before, just keyed on the
  // new tenancy column.
  const { data: contact, error: contactErr } = await db
    .from('contacts')
    .select('id, phone, marketing_hold_until')
    .eq('id', input.contactId)
    .eq('account_id', input.accountId)
    .maybeSingle()
  if (contactErr || !contact) {
    throw new Error('contact not found for this account')
  }
  const rawPhone =
    (input.kind === 'template' ? input.toPhone : undefined) || contact.phone
  if (!hasWhatsAppPhone(rawPhone)) {
    throw new Error('contact has no phone number')
  }

  const sanitized = sanitizePhoneForMeta(rawPhone)
  if (!isValidE164(sanitized)) {
    throw new Error(`contact phone invalid: ${contact.phone}`)
  }

  if (
    input.kind === 'template' &&
    isMarketingTemplateName(input.templateName) &&
    isStoreOwnerPhone(sanitized)
  ) {
    throw new Error('skipped: store owner (no marketing)')
  }

  if (
    input.kind === 'template' &&
    isMarketingTemplateName(input.templateName) &&
    isMarketingHoldActive(contact.marketing_hold_until)
  ) {
    throw new Error('skipped: marketing hold')
  }

  const { data: config, error: configErr } = await db
    .from('whatsapp_config')
    .select('*')
    .eq('account_id', input.accountId)
    .single()
  if (configErr || !config) {
    throw new Error('WhatsApp not configured for this account')
  }

  const accessToken = decrypt(config.access_token)

  const attempt = async (phone: string): Promise<string> => {
    if (input.kind === 'template') {
      const requestedLang = input.language || 'en_US'
      let { data: templateRow } = await db
        .from('message_templates')
        .select('*')
        .eq('account_id', input.accountId)
        .eq('name', input.templateName)
        .eq('language', requestedLang)
        .maybeSingle()

      if (!templateRow) {
        const { data: fallbackRow } = await db
          .from('message_templates')
          .select('*')
          .eq('account_id', input.accountId)
          .eq('name', input.templateName)
          .maybeSingle()
        if (fallbackRow) {
          templateRow = fallbackRow
        }
      }
      if (!templateRow) {
        // Without the row Meta gets no image header (#132012). Recipes
        // carry the same header/body/buttons that were approved.
        const recipe = recipeByName(input.templateName)
        if (recipe) {
          templateRow = {
            ...recipeToDraftInsert(recipe, input.accountId, input.userId),
            name: input.templateName,
            status: 'APPROVED',
          }
        }
      }
      ;(input as any)._templateRow = templateRow

      if (templateRow?.category === 'MARKETING') {
        const { canSendMarketing } = await import('@/lib/whatsapp/opt-in-helper')
        const allowed = await canSendMarketing(input.contactId)
        if (!allowed) {
          throw new Error('skipped_no_consent')
        }
      }

      const rewrittenParams = (input.params || []).map((p, index) => {
        const raw = /myshopify\.com/i.test(String(p)) ? toCustomerStoreUrl(String(p)) : String(p)
        // {{1}} is customer_name on every DivyaPrabha recipe.
        return index === 0 ? sanitizeGreetingParam(raw, contact.phone) : raw
      })

      const messageParams: any = {
        body: rewrittenParams,
      }

      if (/^wacrm_cod_confirmation/.test(input.templateName)) {
        messageParams.buttonParams = {
          0: 'confirm_cod',
          1: 'cancel_cod',
        }
      } else {
        const recipe = recipeByName(input.templateName)
        if (recipe) {
          const { data: checkout } = await db
            .from('shopify_checkouts')
            .select('abandoned_checkout_url, line_items')
            .eq('contact_id', input.contactId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle()
          const { data: order } = await db
            .from('shopify_orders')
            .select('tracking_url, line_items')
            .eq('contact_id', input.contactId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle()
          let wcid: string | undefined
          const needsWcid = recipe.button_url_sources.some(
            (s) =>
              s === 'checkout_url' ||
              s === 'product_url' ||
              s === 'bestsellers' ||
              s === 'storefront',
          )
          if (needsWcid) {
            try {
              const { resolveStoreForAccount } = await import(
                '@/lib/visitors/account-store'
              )
              const { ensureContactLinkToken } = await import(
                '@/lib/visitors/tokens'
              )
              const store = await resolveStoreForAccount(db, input.accountId)
              if (store) {
                wcid =
                  (await ensureContactLinkToken(db, {
                    storeId: store.id,
                    organizationId: store.organization_id,
                    accountId: input.accountId,
                    contactId: input.contactId,
                  })) || undefined
              }
            } catch (err) {
              console.warn(
                '[meta-send] wcid token skipped:',
                err instanceof Error ? err.message : err,
              )
            }
          }
          messageParams.buttonParams = buildRecipeButtonParams(recipe, {
            checkout_url:
              input.buttonUrls?.checkout_url ||
              checkout?.abandoned_checkout_url ||
              undefined,
            product_url: input.buttonUrls?.product_url,
            tracking_url:
              input.buttonUrls?.tracking_url ||
              order?.tracking_url ||
              undefined,
            followup_token: input.buttonUrls?.followup_token,
            wcid,
          })
        }
      }

      if (templateRow?.header_type === 'image') {
        const productImage = input.headerMediaUrl
          ? input.headerMediaUrl
          : isOrderTemplateName(input.templateName)
          ? (await resolveOrderHeaderImage(db, {
              contactId: input.contactId,
              shopifyOrderId: input.shopifyOrderId,
            })) || defaultHeaderImageUrl()
          : await resolveContactShopifyHeaderImage(db, input.contactId)
        messageParams.headerMediaUrl = resolveHeaderMediaUrl(
          templateRow,
          productImage,
        )
      }

      ;(input as any)._messageParams = messageParams

      const r = await sendTemplateMessage({
        phoneNumberId: config.phone_number_id,
        accessToken,
        to: phone,
        templateName: input.templateName,
        language: templateRow?.language || input.language || 'en_US',
        params: rewrittenParams,
        template: templateRow || undefined,
        messageParams,
        wabaId: config.waba_id || undefined,
      })
      return r.messageId
    }
    const r = await sendTextMessage({
      phoneNumberId: config.phone_number_id,
      accessToken,
      to: phone,
      text: input.text,
    })
    return r.messageId
  }

  // Same phone-variant retry as /api/whatsapp/send — Meta sandbox and
  // numbers registered with/without a trunk 0 both require this to
  // reliably land a message.
  const variants = phoneVariants(sanitized)
  let workingPhone = sanitized
  let waMessageId = ''
  let lastError: unknown = null
  for (let i = 0; i < variants.length; i++) {
    const v = variants[i]
    try {
      waMessageId = await attempt(v)
      workingPhone = v
      lastError = null
      break
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (isRecipientNotAllowedError(msg)) {
        console.warn(
          `[meta-send] #131030 sandbox restriction — phone ${v} is not in Meta's test recipient list. ` +
          `Add it at: https://developers.facebook.com/apps → WhatsApp → API Setup → Test numbers.`
        )
        lastError = err
        break
      }
      if (isUndeliverableRecipientError(msg) && i < variants.length - 1) {
        lastError = err
        continue
      }
      throw err
    }
  }
  if (lastError) throw lastError

  if (workingPhone !== sanitized) {
    await db.from('contacts').update({ phone: workingPhone }).eq('id', contact.id)
  }

  // Persist the sent message so it appears in the inbox with a real
  // Meta message id. sender_type='bot' distinguishes automation sends
  // from manual agent sends.
  const content_type = input.kind === 'template' ? 'template' : 'text'
  const template_name = input.kind === 'template' ? input.templateName : null

  let content_text = input.kind === 'text' ? input.text : null
  if (input.kind === 'template') {
    // Render interpolated body text so the inbox bubble and list preview display full message content
    const templateBody = (input as any)._templateRow?.body_text || `Template: ${input.templateName}`
    content_text = renderTemplateBody(templateBody, input.params || [])
  }

  const templateRow = (input as any)._templateRow
  const messageParams = (input as any)._messageParams || {}

  const { error: msgErr } = await db.from('messages').insert({
    conversation_id: input.conversationId,
    sender_type: 'bot',
    content_type,
    content_text,
    media_url:
      input.kind === 'template'
        ? messageParams.headerMediaUrl ||
          (templateRow?.header_type === 'image' ? defaultHeaderImageUrl() : null)
        : null,
    template_name,
    template_payload:
      input.kind === 'template' && templateRow
        ? buildTemplateCustomerView(templateRow, messageParams)
        : null,
    message_id: waMessageId,
    status: 'sent',
  })
  if (msgErr) {
    console.error(
      `[meta-send] sent to Meta (${waMessageId}) but DB insert failed: ${msgErr.message}`,
    )
  }

  await db
    .from('conversations')
    .update({
      last_message_text: content_text || (input.kind === 'template' ? `Template: ${input.templateName}` : input.text),
      last_message_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.conversationId)

  return { whatsapp_message_id: waMessageId }
}
