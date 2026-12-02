import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }) => {
  const { payload, shop } = await authenticate.webhook(request);
  const orderIds = (payload?.orders_to_redact || []).map((id) => String(id).split("/").at(-1));
  if (orderIds.length) {
    await db.orderSnapshot.deleteMany({
      where: { shop, orderGid: { in: orderIds.map((id) => `gid://shopify/Order/${id}`) } },
    });
  }
  return new Response(null, { status: 200 });
};
