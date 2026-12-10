import { useEffect, useMemo, useState } from "react";
import { useFetcher, useLoaderData, useRevalidator } from "@remix-run/react";
import { Banner, BlockStack, Button, Card, Checkbox, IndexTable, InlineStack, Page, Select, Text, TextField } from "@shopify/polaris";
import { TitleBar } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";

const DASHBOARD_QUERY = `#graphql
  query OrderManagementDashboard($first: Int!, $after: String, $customerQuery: String, $productQuery: String) {
    shop { currencyCode }
    customers(first: 50, sortKey: NAME, query: $customerQuery) {
      nodes { id displayName defaultEmailAddress { emailAddress } }
    }
    products(first: 50, sortKey: TITLE, query: $productQuery) {
      nodes { id title variants(first: 20) { nodes { id title price availableForSale } } }
    }
    orders(first: $first, after: $after, sortKey: CREATED_AT, reverse: true) {
      nodes {
        id name createdAt cancelledAt displayFulfillmentStatus displayFinancialStatus note email
        customer { displayName defaultEmailAddress { emailAddress } }
        currentTotalPriceSet { shopMoney { amount currencyCode } }
        totalOutstandingSet { shopMoney { amount currencyCode } }
        lineItems(first: 250) { nodes { id title quantity originalUnitPriceSet { shopMoney { amount currencyCode } } } pageInfo { hasNextPage } }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;
const ORDER_QUERY = `#graphql
  query OrderForUpdate($id: ID!) {
    order(id: $id) {
      id name cancelledAt closedAt displayFulfillmentStatus displayFinancialStatus note email
      lineItems(first: 250) { nodes { id title quantity } }
    }
  }
`;
const CREATE_ORDER = `#graphql
  mutation CreateOrder($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
    orderCreate(order: $order, options: $options) {
      order { id name displayFinancialStatus }
      userErrors { field message }
    }
  }
`;
const UPDATE_ORDER = `#graphql
  mutation UpdateOrder($input: OrderInput!) {
    orderUpdate(input: $input) { order { id name note } userErrors { field message } }
  }
`;
const BEGIN_EDIT = `#graphql
  mutation BeginOrderEdit($id: ID!) {
    orderEditBegin(id: $id) { calculatedOrder { id originalOrder { id name } lineItems(first: 100) { nodes { id quantity title } } } userErrors { field message } }
  }
`;
const SET_QUANTITY = `#graphql
  mutation SetOrderLineQuantity($id: ID!, $lineItemId: ID!, $quantity: Int!, $restock: Boolean) {
    orderEditSetQuantity(id: $id, lineItemId: $lineItemId, quantity: $quantity, restock: $restock) {
      calculatedOrder { id }
      userErrors { field message }
    }
  }
`;
const COMMIT_EDIT = `#graphql
  mutation CommitOrderEdit($id: ID!, $notifyCustomer: Boolean, $staffNote: String) {
    orderEditCommit(id: $id, notifyCustomer: $notifyCustomer, staffNote: $staffNote) {
      order { id name }
      userErrors { field message }
    }
  }
`;
const CANCEL_ORDER = `#graphql
  mutation CancelOrder($orderId: ID!, $notifyCustomer: Boolean, $refundMethod: OrderCancelRefundMethodInput!, $restock: Boolean!, $reason: OrderCancelReason!, $staffNote: String) {
    orderCancel(orderId: $orderId, notifyCustomer: $notifyCustomer, refundMethod: $refundMethod, restock: $restock, reason: $reason, staffNote: $staffNote) {
      job { id done }
      orderCancelUserErrors { field message }
    }
  }
`;
const MARK_PAID = `#graphql
  mutation MarkOrderAsPaid($input: OrderMarkAsPaidInput!) {
    orderMarkAsPaid(input: $input) { order { id name displayFinancialStatus } userErrors { field message } }
  }
`;
const SEND_INVOICE = `#graphql
  mutation SendOrderInvoice($id: ID!, $email: EmailInput!) {
    orderInvoiceSend(id: $id, email: $email) { userErrors { field message } }
  }
`;

async function graphqlData(response) {
  const body = await response.json();
  if (!response.ok || body.errors?.length) throw new Error(body.errors?.map((error) => error.message).join("; ") || "Shopify API request failed");
  return body.data;
}

function errorsOf(payload, key) {
  return payload?.[key]?.userErrors || payload?.[key]?.orderCancelUserErrors || [];
}

export const loader = async ({ request }) => {
  const { admin } = await authenticate.admin(request);
  const url = new URL(request.url);
  const cursor = url.searchParams.get("after");
  const customerQuery = url.searchParams.get("customerQuery")?.trim();
  const productQuery = url.searchParams.get("productQuery")?.trim();
  const data = await graphqlData(await admin.graphql(DASHBOARD_QUERY, { variables: {
    first: 25, after: cursor, customerQuery: customerQuery || null, productQuery: productQuery || null,
  } }));
  return {
    currencyCode: data.shop.currencyCode,
    customers: data.customers.nodes,
    products: data.products.nodes.flatMap((product) => product.variants.nodes
      .filter((variant) => variant.availableForSale)
      .map((variant) => ({ id: variant.id, productId: product.id, productTitle: product.title, title: variant.title, price: Number(variant.price) }))),
    orders: data.orders.nodes.map((order) => ({ ...order, lineItems: order.lineItems.nodes, hasMoreLineItems: order.lineItems.pageInfo.hasNextPage })),
    pageInfo: data.orders.pageInfo,
  };
};

export const action = async ({ request }) => {
  const { admin } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") || "");
  const orderId = String(form.get("orderId") || "");
  if (orderId && !/^gid:\/\/shopify\/Order\/\d+$/.test(orderId)) return { error: "Invalid Shopify order ID." };
  try {
    if (intent === "create") {
      const customerId = String(form.get("customerId") || "");
      if (!/^gid:\/\/shopify\/Customer\/\d+$/.test(customerId)) return { error: "Select a customer from the store." };
      let items;
      try { items = JSON.parse(String(form.get("items") || "[]")); } catch { return { error: "Review the selected products and quantities." }; }
      if (!Array.isArray(items) || !items.length || items.length > 50 || items.some((item) =>
        !/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(item.variantId) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 1000)) {
        return { error: "Add between 1 and 50 valid store product variants, each with a quantity from 1 to 1,000." };
      }
      const input = {
        customer: { toAssociate: { id: customerId } },
        lineItems: items.map(({ variantId, quantity }) => ({ variantId, quantity })),
        email: String(form.get("email") || "").trim() || undefined,
        note: String(form.get("note") || "").trim() || undefined,
      };
      const result = await graphqlData(await admin.graphql(CREATE_ORDER, { variables: { order: input, options: { inventoryBehaviour: "DECREMENT_OBEYING_POLICY", sendReceipt: false, sendFulfillmentReceipt: false } } }));
      const errors = errorsOf(result, "orderCreate");
      if (errors.length) return { error: errors.map((item) => item.message).join("; ") };
      return { message: `Order ${result.orderCreate.order.name} created.`, orderId: result.orderCreate.order.id };
    }

    if (!orderId) return { error: "Select an order first." };
    if (["update", "edit", "paid", "invoice", "cancel"].includes(intent)) {
      const { order } = await graphqlData(await admin.graphql(ORDER_QUERY, { variables: { id: orderId } }));
      if (!order) return { error: "Order not found in this store." };
      if (intent !== "update" && order.cancelledAt) return { error: "This order is already cancelled." };
      if (intent === "update") {
        if (order.cancelledAt) return { error: "Cancelled orders cannot be updated." };
        const result = await graphqlData(await admin.graphql(UPDATE_ORDER, { variables: { input: { id: orderId, note: String(form.get("note") || "") } } }));
        const errors = errorsOf(result, "orderUpdate");
        return errors.length ? { error: errors.map((item) => item.message).join("; ") } : { message: `Order ${order.name} note updated.` };
      }
      if (intent === "edit") {
        if (order.closedAt || order.displayFulfillmentStatus === "FULFILLED") return { error: "Shopify does not allow line item edits on closed or fulfilled orders." };
        let quantities;
        try { quantities = JSON.parse(String(form.get("quantities") || "{}")); } catch { return { error: "Enter a valid quantity for each order item." }; }
        const begin = await graphqlData(await admin.graphql(BEGIN_EDIT, { variables: { id: orderId } }));
        let current = begin.orderEditBegin;
        if (current.userErrors?.length || !current.calculatedOrder?.id) return { error: current.userErrors?.map((item) => item.message).join("; ") || "Shopify could not start an order edit." };
        for (const [index, item] of current.calculatedOrder.lineItems.nodes.entries()) {
          const sourceItem = order.lineItems[index];
          const quantity = Number(quantities[sourceItem?.id]);
          if (!Number.isInteger(quantity) || quantity < 0 || quantity > 1000 || quantity === item.quantity) continue;
          const changed = await graphqlData(await admin.graphql(SET_QUANTITY, { variables: { id: current.calculatedOrder.id, lineItemId: item.id, quantity, restock: quantity < item.quantity } }));
          if (changed.orderEditSetQuantity.userErrors?.length) return { error: changed.orderEditSetQuantity.userErrors.map((item) => item.message).join("; ") };
        }
        const committed = await graphqlData(await admin.graphql(COMMIT_EDIT, { variables: { id: current.calculatedOrder.id, notifyCustomer: form.get("notifyCustomer") === "on", staffNote: "Order updated in Order Management" } }));
        const errors = errorsOf(committed, "orderEditCommit");
        return errors.length ? { error: errors.map((item) => item.message).join("; ") } : { message: `Order ${order.name} updated.` };
      }
      if (intent === "cancel") {
        const result = await graphqlData(await admin.graphql(CANCEL_ORDER, { variables: {
          orderId, notifyCustomer: form.get("notifyCustomer") === "on",
          refundMethod: { originalPaymentMethodsRefund: true }, restock: form.get("restock") === "on",
          reason: String(form.get("reason") || "OTHER"), staffNote: String(form.get("staffNote") || "") || undefined,
        } }));
        const errors = errorsOf(result, "orderCancel");
        return errors.length ? { error: errors.map((item) => item.message).join("; ") } : { message: `Cancellation requested for ${order.name}. Shopify may process it asynchronously.` };
      }
      if (intent === "paid") {
        if (!(Number(order.totalOutstandingSet?.shopMoney?.amount) > 0)) return { error: "Shopify reports no outstanding balance to mark as paid." };
        const result = await graphqlData(await admin.graphql(MARK_PAID, { variables: { input: { id: orderId } } }));
        const errors = errorsOf(result, "orderMarkAsPaid");
        return errors.length ? { error: errors.map((item) => item.message).join("; ") } : { message: `Payment recorded for ${order.name}. This records an external payment; it does not charge a card.` };
      }
      if (intent === "invoice") {
        const email = String(form.get("email") || order.email || order.customer?.defaultEmailAddress?.emailAddress || "").trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter a valid customer email address before sending the invoice." };
        const result = await graphqlData(await admin.graphql(SEND_INVOICE, { variables: { id: orderId, email: { to: email, subject: `Invoice for ${order.name}`, customMessage: "Please review your order invoice." } } }));
        const errors = errorsOf(result, "orderInvoiceSend");
        return errors.length ? { error: errors.map((item) => item.message).join("; ") } : { message: `Invoice sent to ${email} for ${order.name}.` };
      }
    }
    return { error: "Unsupported order action." };
  } catch (error) {
    return { error: error.message || "Shopify could not complete the order action." };
  }
};

export default function OrdersPage() {
  const { orders, customers, products, currencyCode, pageInfo } = useLoaderData();
  const fetcher = useFetcher();
  const revalidator = useRevalidator();
  const [customerId, setCustomerId] = useState("");
  const [customerSearch, setCustomerSearch] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [selectedItems, setSelectedItems] = useState({});
  const [orderSearch, setOrderSearch] = useState("");
  const [email, setEmail] = useState("");
  const resourceName = useMemo(() => ({ singular: "order", plural: "orders" }), []);
  const busy = fetcher.state !== "idle";
  const money = (amount, currency = currencyCode) => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(amount || 0));
  const searchCustomers = searchFetcher.data?.customers || customers;
  const searchProducts = searchFetcher.data?.products || products;
  const filteredProducts = searchProducts.slice(0, 50);
  const chosenItems = Object.entries(selectedItems).filter(([, quantity]) => Number(quantity) > 0).map(([variantId, quantity]) => ({ variantId, quantity: Number(quantity) }));
  const total = chosenItems.reduce((sum, item) => sum + (searchProducts.find((product) => product.id === item.variantId)?.price || products.find((product) => product.id === item.variantId)?.price || 0) * item.quantity, 0);
  const visibleOrders = orders.filter((order) => `${order.name} ${order.customer?.displayName || ""} ${order.displayFinancialStatus || ""}`.toLowerCase().includes(orderSearch.toLowerCase()));
  const [editQuantities, setEditQuantities] = useState({});
  const [notifyEdit, setNotifyEdit] = useState(false);
  const [editOrderId, setEditOrderId] = useState("");
  const [noteOrderId, setNoteOrderId] = useState("");
  const [notes, setNotes] = useState({});
  const searchFetcher = useFetcher();
  const submit = (data) => fetcher.submit(data, { method: "post" });
  useEffect(() => { if (fetcher.data?.message && !busy) revalidator.revalidate(); }, [fetcher.data, busy, revalidator]);
  useEffect(() => {
    const timer = setTimeout(() => {
      const params = new URLSearchParams();
      if (customerSearch.trim()) params.set("customerQuery", customerSearch.trim());
      if (productSearch.trim()) params.set("productQuery", productSearch.trim());
      if (params.size) searchFetcher.load(`?${d}{params.toString()}`);
    }, 300);
    return () => clearTimeout(timer);
  }, [customerSearch, productSearch]);

  const rowMarkup = visibleOrders.map((order, index) => (
    <IndexTable.Row id={order.id} key={order.id} position={index}>
      <IndexTable.Cell><BlockStack gap="100"><Text as="span" fontWeight="semibold">{order.name}</Text><Text as="span" tone="subdued">{order.customer?.displayName || "Guest"} · {new Date(order.createdAt).toLocaleDateString()}</Text></BlockStack></IndexTable.Cell>
      <IndexTable.Cell>{money(order.currentTotalPriceSet.shopMoney.amount, order.currentTotalPriceSet.shopMoney.currencyCode)}</IndexTable.Cell>
      <IndexTable.Cell>{order.displayFinancialStatus || "PENDING"}{Number(order.totalOutstandingSet?.shopMoney?.amount) > 0 && <Text as="span" tone="subdued"> · {money(order.totalOutstandingSet.shopMoney.amount, order.totalOutstandingSet.shopMoney.currencyCode)} due</Text>}</IndexTable.Cell>
      <IndexTable.Cell>{order.displayFulfillmentStatus || "UNFULFILLED"}</IndexTable.Cell>
      <IndexTable.Cell>{order.cancelledAt ? "Cancelled" : "Open"}</IndexTable.Cell>
      <IndexTable.Cell><BlockStack gap="200">
        <Text as="span" tone="subdued">{order.lineItems.slice(0, 3).map((item) => `${item.quantity} × ${item.title}`).join(", ")}{order.hasMoreLineItems ? ", …" : ""}</Text>
        {!order.cancelledAt && <InlineStack gap="100" wrap>
          <Button size="slim" onClick={() => { setEditOrderId(editOrderId === order.id ? "" : order.id); setEditQuantities(Object.fromEntries(order.lineItems.map((item) => [item.id, item.quantity]))); }}>Edit items</Button>
          <Button size="slim" onClick={() => { setNoteOrderId(noteOrderId === order.id ? "" : order.id); setNotes((current) => ({ ...current, [order.id]: order.note || "" })); }}>Edit note</Button>
          <Button size="slim" onClick={() => submit({ intent: "paid", orderId: order.id })} disabled={!(Number(order.totalOutstandingSet?.shopMoney?.amount) > 0)}>Record payment</Button>
          <Button size="slim" onClick={() => submit({ intent: "invoice", orderId: order.id, email: order.email || order.customer?.defaultEmailAddress?.emailAddress || "" })}>Send invoice</Button>
          <Button size="slim" tone="critical" onClick={() => { if (confirm(`Cancel ${order.name}? The Shopify action can refund and restock based on your selections.`)) submit({ intent: "cancel", orderId: order.id, reason: "OTHER", notifyCustomer: "on", restock: "on" }); }}>Cancel</Button>
        </InlineStack>}
        {editOrderId === order.id && <Card><BlockStack gap="200"><Text as="strong">Set quantities (0 removes an item)</Text>{order.lineItems.map((item) => <TextField key={item.id} label={item.title} type="number" min={0} value={String(editQuantities[item.id] ?? item.quantity)} onChange={(value) => setEditQuantities((current) => ({ ...current, [item.id]: value }))} autoComplete="off" />)}<Checkbox label="Notify customer of the changes" checked={notifyEdit} onChange={setNotifyEdit}/><Button variant="primary" loading={busy} onClick={() => submit({ intent: "edit", orderId: order.id, quantities: JSON.stringify(editQuantities), notifyCustomer: notifyEdit ? "on" : "off" })}>Save item changes</Button></BlockStack></Card>}
        {noteOrderId === order.id && <InlineStack gap="200"><TextField label="Order note" labelHidden value={notes[order.id] || ""} onChange={(value) => setNotes((current) => ({ ...current, [order.id]: value }))} autoComplete="off"/><Button loading={busy} onClick={() => submit({ intent: "update", orderId: order.id, note: notes[order.id] || "" })}>Save note</Button></InlineStack>}
      </BlockStack></IndexTable.Cell>
    </IndexTable.Row>
  ));

  return <Page fullWidth><TitleBar title="Order management"/><BlockStack gap="400">
    {fetcher.data?.message && <Banner tone="success"><p>{fetcher.data.message}</p></Banner>}
    {fetcher.data?.error && <Banner tone="critical"><p>{fetcher.data.error}</p></Banner>}
    <Card><BlockStack gap="300"><Text as="h2" variant="headingMd">Create an order</Text><Text as="p" tone="subdued">Choose an existing customer and available products. Shopify calculates taxes, discounts, and the final order total when the order is created. Product prices below are estimates before those adjustments.</Text>
      <Select label="Existing customer" options={[{ label: "Select a customer", value: "" }, ...searchCustomers.map((customer) => ({ label: `${customer.displayName}${customer.defaultEmailAddress?.emailAddress ? ` · ${customer.defaultEmailAddress.emailAddress}` : ""}`, value: customer.id }))]} value={customerId} onChange={setCustomerId}/>
      <TextField label="Customer email override (optional)" type="email" value={email} onChange={setEmail} autoComplete="email"/>
      <TextField label="Search store products" value={productSearch} onChange={setProductSearch} autoComplete="off"/>
      {filteredProducts.length ? <BlockStack gap="200">{filteredProducts.map((product) => <InlineStack key={product.id} align="space-between" blockAlign="center"><Text as="span">{product.productTitle}{product.title !== "Default Title" ? ` · ${product.title}` : ""} · {money(product.price)}</Text><TextField label={`${product.productTitle} quantity`} labelHidden type="number" min={0} max={1000} value={String(selectedItems[product.id] || "")} onChange={(value) => setSelectedItems((current) => ({ ...current, [product.id]: value }))} autoComplete="off"/></InlineStack>)}</BlockStack> : <Text as="p" tone="subdued">No available products match this search.</Text>}
      <InlineStack align="space-between"><Text as="strong">Estimated subtotal</Text><Text as="strong">{money(total)}</Text></InlineStack>
      <Button variant="primary" loading={busy} disabled={!customerId || !chosenItems.length} onClick={() => submit({ intent: "create", customerId, email, items: JSON.stringify(chosenItems) })}>Create order</Button>
    </BlockStack></Card>
    <Card><BlockStack gap="300"><InlineStack align="space-between" blockAlign="center"><BlockStack gap="100"><Text as="h2" variant="headingMd">Orders</Text><Text as="p" tone="subdued">Recent orders with fulfillment and payment status. Shopify remains the source of truth.</Text></BlockStack><Button onClick={() => revalidator.revalidate()} loading={revalidator.state !== "idle"}>Refresh</Button></InlineStack>
      <TextField label="Search orders" value={orderSearch} onChange={setOrderSearch} autoComplete="off"/>
      <IndexTable resourceName={resourceName} itemCount={visibleOrders.length} selectable={false} headings={[{ title: "Order and customer" }, { title: "Total" }, { title: "Payment" }, { title: "Fulfillment" }, { title: "Status" }, { title: "Details and actions" }]}>{rowMarkup}</IndexTable>
      {pageInfo.hasNextPage && <Button onClick={() => { const url = new URL(window.location.href); url.searchParams.set("after", pageInfo.endCursor); window.location.assign(url.toString()); }}>Load next 25 orders</Button>}
      {!orders.length && <Text as="p" tone="subdued">No recent orders found.</Text>}
    </BlockStack></Card>
  </BlockStack></Page>;
}
