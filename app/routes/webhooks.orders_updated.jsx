import { authenticate } from "../shopify.server";
import { upsertOrderSnapshot } from "../lib/order-webhook.server";

export const action = async ({ request }) => {
  const { payload, shop } = await authenticate.webhook(request);
  await upsertOrderSnapshot(shop, payload);
  return new Response(null, { status: 200 });
};
