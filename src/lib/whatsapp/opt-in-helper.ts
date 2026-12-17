import { createClient } from "@supabase/supabase-js";
import { isStoreOwnerPhone } from "@/lib/shopify/owner-order-alert";

// Lazy-initialized admin client for background or API scoping
let _adminClient: any = null;
function getSupabaseAdmin() {
  if (!_adminClient) {
    _adminClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    );
  }
  return _adminClient;
}

/**
 * Checks if a contact has consented to receive marketing WhatsApp messages.
 * Returns true if marketing_opt_in is true AND marketing_opt_out_at is null.
 * Store owners never receive marketing (order alerts still send separately).
 */
export async function canSendMarketing(contactId: string): Promise<boolean> {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("contacts")
      .select("phone, marketing_opt_in, whatsapp_marketing_opt_in, marketing_opt_out_at")
      .eq("id", contactId)
      .maybeSingle();

    if (error || !data) return false;
    if (isStoreOwnerPhone(data.phone)) return false;

    return data.marketing_opt_in === true || data.whatsapp_marketing_opt_in === true
      ? data.marketing_opt_out_at === null
      : false;
  } catch (err) {
    console.error("[opt-in-helper] error checking canSendMarketing:", err);
    return false;
  }
}
