import { useMemo } from "react";
import { useLoaderData, useNavigate, useSearchParams } from "@remix-run/react";
import { Banner, BlockStack, Box, Card, InlineStack, Layout, Page, Select, Text } from "@shopify/polaris";
import { TitleBar } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";

const ANALYTICS_ORDERS_QUERY = `#graphql
  query AnalyticsOrders($first: Int!, $after: String, $query: String!) {
    shop { currencyCode }
    orders(first: $first, after: $after, sortKey: CREATED_AT, reverse: false, query: $query) {
      nodes {
        id name createdAt cancelledAt displayFinancialStatus displayFulfillmentStatus
        currentTotalPriceSet { shopMoney { amount currencyCode } }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

async function graphqlData(response) {
  const body = await response.json();
  if (!response.ok || body.errors?.length) {
    throw new Error(body.errors?.map((error) => error.message).join("; ") || "Shopify analytics request failed");
  }
  return body.data;
}

function getDateRange(days) {
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  end.setUTCDate(end.getUTCDate() + 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - days);
  return { start, end };
}

export const loader = async ({ request }) => {
  const { admin } = await authenticate.admin(request);
  const url = new URL(request.url);
  const requestedDays = Number(url.searchParams.get("range"));
  const days = [7, 30, 90].includes(requestedDays) ? requestedDays : 30;
  const { start, end } = getDateRange(days);
  const query = `created_at:>='${start.toISOString()}' created_at:<'${end.toISOString()}'`;
  const orders = [];
  let cursor = null;
  let hasNextPage = true;
  let currencyCode = "USD";
  const pageLimit = 50;

  for (let page = 0; hasNextPage && page < pageLimit; page += 1) {
    const data = await graphqlData(await admin.graphql(ANALYTICS_ORDERS_QUERY, {
      variables: { first: 200, after: cursor, query },
    }));
    currencyCode = data.shop.currencyCode;
    orders.push(...data.orders.nodes);
    hasNextPage = data.orders.pageInfo.hasNextPage;
    cursor = data.orders.pageInfo.endCursor;
  }

  const activeOrders = orders.filter((order) => !order.cancelledAt);
  const sales = activeOrders.reduce((sum, order) => sum + Number(order.currentTotalPriceSet.shopMoney.amount || 0), 0);
  const financial = {};
  const fulfillment = {};
  const daily = new Map();
  for (const order of orders) {
    const financialStatus = order.displayFinancialStatus || "UNKNOWN";
    const fulfillmentStatus = order.displayFulfillmentStatus || "UNFULFILLED";
    financial[financialStatus] = (financial[financialStatus] || 0) + 1;
    fulfillment[fulfillmentStatus] = (fulfillment[fulfillmentStatus] || 0) + 1;
    if (!order.cancelledAt) {
      const day = order.createdAt.slice(0, 10);
      daily.set(day, (daily.get(day) || 0) + Number(order.currentTotalPriceSet.shopMoney.amount || 0));
    }
  }

  const bucketCount = Math.min(days, 14);
  const buckets = Array.from({ length: bucketCount }, (_, index) => {
    const bucketStart = new Date(start);
    bucketStart.setUTCDate(start.getUTCDate() + Math.floor(index * days / bucketCount));
    const bucketEndOffset = Math.floor((index + 1) * days / bucketCount);
    const bucketEnd = new Date(start);
    bucketEnd.setUTCDate(start.getUTCDate() + bucketEndOffset);
    let amount = 0;
    for (const [day, value] of daily) {
      const dayDate = new Date(`${day}T00:00:00Z`);
      if (dayDate >= bucketStart && dayDate < bucketEnd) amount += value;
    }
    return {
      label: bucketStart.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }),
      amount,
    };
  });

  return {
    days,
    currencyCode,
    ordersCount: orders.length,
    activeOrders: activeOrders.length,
    cancelledOrders: orders.length - activeOrders.length,
    sales,
    averageOrderValue: activeOrders.length ? sales / activeOrders.length : 0,
    financial,
    fulfillment,
    buckets,
    truncated: hasNextPage,
    startDate: start.toISOString().slice(0, 10),
    endDate: new Date(end.getTime() - 86400000).toISOString().slice(0, 10),
  };
};

function formatMoney(amount, currencyCode) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: currencyCode, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currencyCode}`;
  }
}

function Metric({ label, value, detail }) {
  return <Card><BlockStack gap="200"><Text as="p" tone="subdued">{label}</Text><Text as="p" variant="headingXl">{value}</Text>{detail && <Text as="p" tone="subdued">{detail}</Text>}</BlockStack></Card>;
}

export default function AnalyticsPage() {
  const data = useLoaderData();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const money = (value) => formatMoney(value, data.currencyCode);
  const maxSales = Math.max(1, ...data.buckets.map((bucket) => bucket.amount));
  const financialRows = useMemo(() => Object.entries(data.financial).sort((a, b) => b[1] - a[1]), [data.financial]);
  const fulfillmentRows = useMemo(() => Object.entries(data.fulfillment).sort((a, b) => b[1] - a[1]), [data.fulfillment]);

  return <Page fullWidth>
    <TitleBar title="Analytics" />
    <BlockStack gap="400">
      {data.truncated && <Banner tone="warning"><p>Shopify returned the first 10,000 orders in this date range. Narrow the date range for complete totals.</p></Banner>}
      <InlineStack align="space-between" blockAlign="center">
        <BlockStack gap="100"><Text as="h2" variant="headingMd">Store performance</Text><Text as="p" tone="subdued">{data.startDate} through {data.endDate} · currency: {data.currencyCode}</Text></BlockStack>
        <Select label="Date range" labelHidden options={[{ label: "Last 7 days", value: "7" }, { label: "Last 30 days", value: "30" }, { label: "Last 90 days", value: "90" }]} value={String(data.days)} onChange={(value) => { const params = new URLSearchParams(searchParams); params.set("range", value); navigate(`?${params.toString()}`); }} />
      </InlineStack>
      <Layout>
        <Layout.Section variant="oneThird"><Metric label="Sales" value={money(data.sales)} detail="Excludes cancelled orders; uses Shopify's current order totals." /></Layout.Section>
        <Layout.Section variant="oneThird"><Metric label="Orders" value={data.activeOrders.toLocaleString()} detail={`${data.cancelledOrders.toLocaleString()} cancelled during this period`} /></Layout.Section>
        <Layout.Section variant="oneThird"><Metric label="Average order value" value={money(data.averageOrderValue)} detail="Net sales divided by non-cancelled orders" /></Layout.Section>
      </Layout>
      <Layout>
        <Layout.Section>
          <Card><BlockStack gap="400"><BlockStack gap="100"><Text as="h2" variant="headingMd">Sales trend</Text><Text as="p" tone="subdued">Net sales grouped into {data.buckets.length} time buckets.</Text></BlockStack>
            <InlineStack gap="200" blockAlign="end" wrap={false}>
              {data.buckets.map((bucket, index) => <div key={`${bucket.label}-${index}`} title={`${bucket.label}: ${money(bucket.amount)}`} aria-label={`${bucket.label}: ${money(bucket.amount)}`} style={{ flex: 1, minWidth: 0, textAlign: "center" }}>
                <div style={{ height: "180px", display: "flex", alignItems: "end", justifyContent: "center" }}><div style={{ width: "72%", height: `${Math.max(3, bucket.amount / maxSales * 100)}%`, background: "#008060", borderRadius: "4px 4px 0 0" }} /></div>
                <Text as="span" variant="bodySm" tone="subdued">{data.buckets.length <= 7 || index % 2 === 0 ? bucket.label : ""}</Text>
              </div>)}
            </InlineStack>
            {!data.activeOrders && <Text as="p" tone="subdued">No sales were found for this date range.</Text>}
          </BlockStack></Card>
        </Layout.Section>
      </Layout>
      <Layout>
        <Layout.Section variant="oneHalf"><Card><BlockStack gap="300"><Text as="h2" variant="headingMd">Payment status</Text>{financialRows.map(([status, count]) => <InlineStack key={status} align="space-between"><Text as="span">{status.replaceAll("_", " ")}</Text><Text as="span" fontWeight="semibold">{count.toLocaleString()}</Text></InlineStack>)}{!financialRows.length && <Text as="p" tone="subdued">No orders in this range.</Text>}</BlockStack></Card></Layout.Section>
        <Layout.Section variant="oneHalf"><Card><BlockStack gap="300"><Text as="h2" variant="headingMd">Fulfillment status</Text>{fulfillmentRows.map(([status, count]) => <InlineStack key={status} align="space-between"><Text as="span">{status.replaceAll("_", " ")}</Text><Text as="span" fontWeight="semibold">{count.toLocaleString()}</Text></InlineStack>)}{!fulfillmentRows.length && <Text as="p" tone="subdued">No orders in this range.</Text>}</BlockStack></Card></Layout.Section>
      </Layout>
      <Box paddingBlockEnd="400"><Text as="p" tone="subdued">Analytics are calculated from Shopify Admin API order data at page load. Sales exclude cancelled orders and reflect each order’s current total.</Text></Box>
    </BlockStack>
  </Page>;
}
