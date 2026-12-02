import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }) => {
  const { shop, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  // Webhooks can be retried, and Shopify may omit the session after uninstall.
  // Always clear stored credentials and mark the shop uninstalled.
  await db.$transaction([
    db.session.deleteMany({ where: { shop } }),
    db.shop.updateMany({
      where: { shop },
      data: {
        accessToken: null,
        installed: false,
        status: "uninstalled",
        uninstalledAt: new Date(),
      },
    }),
  ]);

  return new Response();
};
