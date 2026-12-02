import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }) => {
  const { shop, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  // Webhooks can be retried, and Shopify may omit the session after uninstall.
  // Keep a minimal lifecycle record so installs/uninstalls remain observable;
  // revoke credentials and remove cached order data immediately.
  await db.$transaction([
    db.session.deleteMany({ where: { shop } }),
    db.orderSnapshot.deleteMany({ where: { shop } }),
    db.shop.upsert({
      where: { shop },
      create: {
        shop,
        accessToken: null,
        installed: false,
        status: "uninstalled",
        uninstalledAt: new Date(),
      },
      update: {
        accessToken: null,
        installed: false,
        status: "uninstalled",
        uninstalledAt: new Date(),
        ordersInitializedAt: null,
      },
    }),
  ]);

  return new Response();
};
