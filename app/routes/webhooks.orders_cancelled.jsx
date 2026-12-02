import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }) => {
  const { payload, shop } = await authenticate.webhook(request);
  if (payload?.id) {
    await db.orderSnapshot.deleteMany({
      where: { shop, orderGid: `gid://shopify/Order/${payload.id}` },
    });
  }
  return new Response(null, { status: 200 });
};
