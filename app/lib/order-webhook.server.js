import db from "../db.server";

const INITIAL_ORDERS_QUERY = `#graphql
  query InitialUnfulfilledOrders {
    orders(first: 50, sortKey: CREATED_AT, reverse: true,
      query: "fulfillment_status:unfulfilled OR fulfillment_status:partial") {
      edges { node { id name createdAt updatedAt displayFulfillmentStatus } }
    }
  }
`;

export async function bootstrapRecentOrders(admin, shop) {
  const response = await admin.graphql(INITIAL_ORDERS_QUERY);
  const body = await response.json();
  if (!response.ok || body.errors?.length) {
    throw new Error(body.errors?.map((error) => error.message).join("; ") || "Shopify order sync failed");
  }
  for (const { node } of body.data?.orders?.edges || []) {
    await upsertOrderSnapshot(shop, node);
  }
  await db.shop.update({ where: { shop }, data: { ordersInitializedAt: new Date() } });
}

export async function upsertOrderSnapshot(shop, payload) {
  const installation = await db.shop.findUnique({
    where: { shop },
    select: { installed: true },
  });
  // Ignore late webhook retries after uninstall has revoked the installation.
  if (!installation?.installed) return;
  if (!payload?.id) throw new Error("Order payload has no id");
  const numericId = String(payload.id).split("/").at(-1);
  const orderGid = `gid://shopify/Order/${numericId}`;
  const createdAt = payload.created_at || payload.createdAt
    ? new Date(payload.created_at || payload.createdAt) : new Date();
  const updatedAt = payload.updated_at || payload.updatedAt
    ? new Date(payload.updated_at || payload.updatedAt) : createdAt;
  const fulfillmentStatus = String(
    payload.fulfillment_status || payload.displayFulfillmentStatus || payload.fulfillmentStatus || "UNFULFILLED",
  ).toUpperCase();
  if (["FULFILLED", "CANCELLED"].includes(fulfillmentStatus)) {
    await db.orderSnapshot.deleteMany({ where: { shop, orderGid } });
    return;
  }
  const data = {
    shop,
    orderGid,
    name: String(payload.name || `#${payload.id}`).slice(0, 64),
    fulfillmentStatus,
    createdAt,
    updatedAt,
  };

  await db.orderSnapshot.upsert({
    where: { shop_orderGid: { shop, orderGid } },
    create: data,
    update: data,
  });
}
