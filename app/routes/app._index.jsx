import { useEffect, useMemo, useState } from "react";
import { useFetcher, useLoaderData, useRevalidator } from "@remix-run/react";
import { Banner, BlockStack, Button, Card, IndexTable, InlineStack, Page, Text, TextField } from "@shopify/polaris";
import { TitleBar } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { bootstrapRecentOrders } from "../lib/order-webhook.server";

const FULFILLMENT_ORDERS_QUERY = `#graphql
  query FulfillmentOrdersForOrder($id: ID!) {
    order(id: $id) {
      displayFulfillmentStatus
      fulfillmentOrders(first: 10) {
        nodes { id status requestStatus assignedLocation { location { id } } }
      }
    }
  }
`;
const ORDER_TABLE_DETAILS_QUERY = `#graphql
  query OrderTableDetails($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Order {
        id
        customer { firstName lastName }
        currentTotalPriceSet { shopMoney { amount currencyCode } }
        lineItems(first: 5) {
          nodes { name quantity }
          pageInfo { hasNextPage }
        }
      }
    }
  }
`;
const FULFILLMENT_MUTATION = `#graphql
  mutation CreateFulfillment($fulfillment: FulfillmentInput!) {
    fulfillmentCreate(fulfillment: $fulfillment) {
      fulfillment { id status }
      userErrors { field message }
    }
  }
`;

async function graphqlData(response) {
  const body = await response.json();
  if (!response.ok || body.errors?.length) {
    throw new Error(body.errors?.map((error) => error.message).join("; ") || "Shopify API request failed");
  }
  return body.data;
}

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = await db.shop.findUnique({ where: { shop: session.shop }, select: { ordersInitializedAt: true } });
  if (!shop?.ordersInitializedAt) await bootstrapRecentOrders(admin, session.shop);
  const orders = await db.orderSnapshot.findMany({
    where: { shop: session.shop, fulfillmentStatus: { not: "FULFILLED" } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { orderGid: true, name: true, createdAt: true, fulfillmentStatus: true },
  });
  const details = orders.length
    ? await graphqlData(await admin.graphql(ORDER_TABLE_DETAILS_QUERY, {
      variables: { ids: orders.map((order) => order.orderGid) },
    }))
    : { nodes: [] };
  const detailsById = new Map((details.nodes || []).filter(Boolean).map((order) => [order.id, order]));
  return {
    orders: orders.map((order) => {
      const detail = detailsById.get(order.orderGid);
      const name = [detail?.customer?.firstName, detail?.customer?.lastName].filter(Boolean).join(" ");
      const total = detail?.currentTotalPriceSet?.shopMoney;
      return {
        ...order,
        id: order.orderGid,
        customerName: name || "Guest",
        totalAmount: total?.amount ?? null,
        currencyCode: total?.currencyCode ?? null,
        products: detail?.lineItems?.nodes ?? [],
        hasMoreProducts: detail?.lineItems?.pageInfo?.hasNextPage ?? false,
      };
    }),
  };
};

export const action = async ({ request }) => {
  const { admin } = await authenticate.admin(request);
  const form = await request.formData();
  let orderIds;
  try {
    orderIds = JSON.parse(String(form.get("orderIds") || "[]"));
  } catch {
    return { error: "Select valid orders to fulfill." };
  }
  if (!Array.isArray(orderIds) || orderIds.length < 1 || orderIds.length > 10 ||
      orderIds.some((id) => typeof id !== "string" || !/^gid:\/\/shopify\/Order\/\d+$/.test(id))) {
    return { error: "Select between 1 and 10 orders per batch." };
  }
  const trackingNumber = String(form.get("trackingNumber") || "").trim();
  if (trackingNumber.length > 100) return { error: "Tracking number must be 100 characters or fewer." };
  const company = String(form.get("company") || "").trim().slice(0, 100);
  const results = [];
  for (const orderId of [...new Set(orderIds)]) {
    try {
      const data = await graphqlData(await admin.graphql(FULFILLMENT_ORDERS_QUERY, { variables: { id: orderId } }));
      const fulfillmentOrders = (data.order?.fulfillmentOrders.nodes || [])
        .filter((item) => item.status === "OPEN" && item.requestStatus === "UNSUBMITTED")
        .filter((item) => item.assignedLocation?.location?.id);
      if (!fulfillmentOrders.length) {
        results.push({ orderId, error: "No open fulfillment order is available." });
        continue;
      }
      const byLocation = new Map();
      for (const fulfillmentOrder of fulfillmentOrders) {
        const locationId = fulfillmentOrder.assignedLocation.location.id;
        byLocation.set(locationId, [...(byLocation.get(locationId) || []), fulfillmentOrder.id]);
      }
      const errors = [];
      for (const fulfillmentOrderIds of byLocation.values()) {
        const result = await graphqlData(await admin.graphql(FULFILLMENT_MUTATION, {
          variables: {
            fulfillment: {
              lineItemsByFulfillmentOrder: fulfillmentOrderIds.map((fulfillmentOrderId) => ({ fulfillmentOrderId })),
              ...(trackingNumber ? { trackingInfo: { number: trackingNumber, ...(company ? { company } : {}) } } : {}),
              notifyCustomer: false,
            },
          },
        }));
        const response = result.fulfillmentCreate;
        const error = response.userErrors?.map((item) => item.message).join("; ") ||
          (!response.fulfillment ? "Shopify did not create a fulfillment." : null);
        if (error) errors.push(error);
      }
      const error = errors.length ? errors.join("; ") : null;
      results.push({ orderId, error });
    } catch (error) {
      results.push({ orderId, error: error.message || "Fulfillment failed" });
    }
  }
  const failed = results.filter((item) => item.error);
  return {
    failed,
    message: `${results.length - failed.length} order(s) fulfilled${failed.length ? `; ${failed.length} failed` : ""}.`,
  };
};

export default function OrdersPage() {
  const { orders } = useLoaderData();
  const fetcher = useFetcher();
  const revalidator = useRevalidator();
  const [selected, setSelected] = useState([]);
  const [trackingNumber, setTrackingNumber] = useState("");
  const [company, setCompany] = useState("");
  const resourceName = useMemo(() => ({ singular: "order", plural: "orders" }), []);
  const loading = fetcher.state !== "idle";
  const formatAmount = (amount, currencyCode) => {
    if (amount == null || !currencyCode) return "—";
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency: currencyCode }).format(Number(amount));
    } catch {
      return `${amount} ${currencyCode}`;
    }
  };

  useEffect(() => {
    const timer = setInterval(() => revalidator.revalidate(), 15000);
    return () => clearInterval(timer);
  }, [revalidator]);
  useEffect(() => {
    if (fetcher.data?.message && !loading) {
      setSelected([]);
      revalidator.revalidate();
    }
  }, [fetcher.data, loading, revalidator]);

  const rowMarkup = orders.map((order, index) => (
    <IndexTable.Row id={order.id} key={order.id} position={index} selected={selected.includes(order.id)}>
      <IndexTable.Cell><Text as="span" fontWeight="semibold">{order.name}</Text></IndexTable.Cell>
      <IndexTable.Cell>{order.customerName}</IndexTable.Cell>
      <IndexTable.Cell>{formatAmount(order.totalAmount, order.currencyCode)}</IndexTable.Cell>
      <IndexTable.Cell>
        <BlockStack gap="100">
          {order.products.length
            ? order.products.map((product, productIndex) => (
              <Text as="span" key={`${product.name}-${productIndex}`}>
                {product.quantity} × {product.name}
              </Text>
            ))
            : <Text as="span" tone="subdued">—</Text>}
          {order.hasMoreProducts && <Text as="span" tone="subdued">More products…</Text>}
        </BlockStack>
      </IndexTable.Cell>
      <IndexTable.Cell>{new Date(order.createdAt).toLocaleDateString()}</IndexTable.Cell>
      <IndexTable.Cell>{order.fulfillmentStatus || "UNFULFILLED"}</IndexTable.Cell>
    </IndexTable.Row>
  ));

  return (
    <Page>
      <TitleBar title="Order fulfillment" />
      <BlockStack gap="400">
        {fetcher.data?.message && <Banner tone={fetcher.data.failed?.length ? "warning" : "success"}>
          <p>{fetcher.data.message}</p>
          {fetcher.data.failed?.map((item) => <p key={item.orderId}>{item.orderId}: {item.error}</p>)}
        </Banner>}
        {fetcher.data?.error && <Banner tone="critical"><p>{fetcher.data.error}</p></Banner>}
        <Card>
          <BlockStack gap="400">
            <InlineStack align="space-between" blockAlign="center">
              <BlockStack gap="100">
                <Text as="h2" variant="headingMd">Unfulfilled orders</Text>
                <Text as="p" tone="subdued">Latest 50 orders. Shopify webhooks update this store's isolated order list.</Text>
              </BlockStack>
              <Button onClick={() => revalidator.revalidate()} loading={revalidator.state !== "idle"}>Refresh</Button>
            </InlineStack>
            <IndexTable
              resourceName={resourceName}
              itemCount={orders.length}
              selectedItemsCount={selected.length}
              onSelectionChange={(type, toggle, selection) => {
                if (type === "all" || type === "page") setSelected(toggle ? orders.map((order) => order.id) : []);
                else if (typeof selection === "string") setSelected((current) => toggle
                  ? [...new Set([...current, selection])]
                  : current.filter((id) => id !== selection));
              }}
              headings={[
                { title: "Order" },
                { title: "Customer" },
                { title: "Total" },
                { title: "Products" },
                { title: "Date" },
                { title: "Fulfillment status" },
              ]}
            >
              {rowMarkup}
            </IndexTable>
            {!orders.length && <Text as="p" tone="subdued">No unfulfilled orders found. New installs begin with the latest 50 open orders.</Text>}
          </BlockStack>
        </Card>
        <Card>
          <fetcher.Form method="post">
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">Fulfill selected orders</Text>
              <Text as="p" tone="subdued">Choose up to 10 orders per batch. Each is submitted separately so one failure does not block others.</Text>
              <InlineStack gap="300" wrap>
                <TextField label="Tracking number" name="trackingNumber" value={trackingNumber} onChange={setTrackingNumber} autoComplete="off" />
                <TextField label="Carrier (optional)" name="company" value={company} onChange={setCompany} autoComplete="off" />
              </InlineStack>
              <input type="hidden" name="orderIds" value={JSON.stringify(selected.slice(0, 10))} />
              <Button variant="primary" submit disabled={!selected.length || selected.length > 10} loading={loading}>
                Fulfill {Math.min(selected.length, 10)} selected
              </Button>
              {selected.length > 10 && <Text as="p" tone="critical">Choose 10 orders or fewer per batch.</Text>}
            </BlockStack>
          </fetcher.Form>
        </Card>
      </BlockStack>
    </Page>
  );
}
