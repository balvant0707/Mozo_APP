import { authenticate } from "../shopify.server";
import db from "../db.server";

// Only the minimum order snapshot is retained (no customer name, email,
// address, or phone). Keep the webhook response as an acknowledgement; Shopify
// requires any requested copy to be delivered directly to the store owner.
export const action = async ({ request }) => {
  const { payload, shop } = await authenticate.webhook(request);
  const installation = await db.shop.findUnique({
    where: { shop },
    select: { contactEmail: true, email: true },
  });
  // Uninstall already purges all retained data. No customer report remains.
  if (!installation) return new Response(null, { status: 200 });
  const recipient = installation?.contactEmail || installation?.email;
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.PRIVACY_FROM_EMAIL;
  if (!recipient || !apiKey || !from) {
    // Returning a failure asks Shopify to retry rather than silently lose a
    // privacy request when the shared email integration is not configured.
    return new Response("Privacy report delivery is not configured", { status: 503 });
  }

  const ids = (payload?.orders_requested || []).map((id) => String(id).split("/").at(-1));
  const orders = ids.length
    ? await db.orderSnapshot.findMany({
        where: { shop, orderGid: { in: ids.map((id) => `gid://shopify/Order/${id}`) } },
        select: { orderGid: true, name: true, fulfillmentStatus: true, createdAt: true, updatedAt: true },
      })
    : [];
  const report = {
    shop,
    requestId: payload?.data_request?.id ?? null,
    customer: {
      id: payload?.customer?.id ?? null,
      email: payload?.customer?.email ?? null,
      phone: payload?.customer?.phone ?? null,
    },
    storedOrderData: orders,
    note: "This app does not retain customer name, email, phone, or address fields.",
  };
  const delivery = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [recipient],
      subject: `Customer data request ${report.requestId ?? ""} for ${shop}`,
      text: `Shopify customer data request. Send the enclosed stored order data to the customer using your store's privacy process.\n\n${JSON.stringify(report, null, 2)}`,
    }),
  });
  if (!delivery.ok) {
    console.error(`Privacy report delivery failed for ${shop}:`, delivery.status);
    return new Response("Privacy report delivery failed", { status: 503 });
  }
  return new Response(null, { status: 200 });
};
