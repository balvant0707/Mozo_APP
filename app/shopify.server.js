import "@shopify/shopify-app-remix/adapters/node";
import {
  ApiVersion,
  AppDistribution,
  shopifyApp,
} from "@shopify/shopify-app-remix/server";
import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";
import prisma from "./db.server";
import { bootstrapRecentOrders } from "./lib/order-webhook.server";

const shopify = shopifyApp({
  apiKey: process.env.SHOPIFY_API_KEY,
  apiSecretKey: process.env.SHOPIFY_API_SECRET || "",
  apiVersion: ApiVersion.April26,
  scopes: [
    "read_orders",
    "write_orders",
    "read_customers",
    "read_products",
    "write_order_edits",
    "read_locations",
    "read_merchant_managed_fulfillment_orders",
    "write_merchant_managed_fulfillment_orders",
  ],
  appUrl: process.env.SHOPIFY_APP_URL || "",
  authPathPrefix: "/auth",
  // `tableName` is the Prisma Client delegate (`prisma.session`), not the
  // physical MySQL identifier. The default correctly resolves that delegate.
  sessionStorage: new PrismaSessionStorage(prisma),
  distribution: AppDistribution.AppStore,
  future: {
    unstable_newEmbeddedAuthStrategy: true,
    expiringOfflineAccessTokens: true,
  },
  ...(process.env.SHOP_CUSTOM_DOMAIN
    ? { customShopDomains: [process.env.SHOP_CUSTOM_DOMAIN] }
    : {}),
  hooks: {
    afterAuth: async ({ session, admin }) => {
      // Shopify's PrismaSessionStorage has already persisted this session
      // before invoking afterAuth. Only persist the app-specific shop record.
      try {
        await prisma.shop.upsert({
          where: { shop: session.shop },
          create: {
            shop: session.shop,
            accessToken: session.accessToken,
            installed: true,
            status: "installed",
            uninstalledAt: null,
          },
          update: {
            shop: session.shop,
            accessToken: session.accessToken,
            installed: true,
            status: "installed",
            uninstalledAt: null,
          },
        });
      } catch (error) {
        console.error(`Unable to persist shop ${session.shop} after auth:`, error);
        // Let Shopify's auth handler return its normal error response. A silent
        // return would make the install appear successful while rows are missing.
        throw error;
      }

      // Retain only the store's contact channel needed to deliver privacy
      // exports. The profile is deleted as part of uninstall/redaction cleanup.
      try {
        const response = await admin.graphql(`#graphql
          query StorePrivacyContact { shop { email contactEmail } }
        `);
        const { data, errors } = await response.json();
        if (errors?.length) throw new Error(errors.map((item) => item.message).join("; "));
        await prisma.shop.update({
          where: { shop: session.shop },
          data: {
            email: data?.shop?.email ?? null,
            contactEmail: data?.shop?.contactEmail ?? null,
          },
        });
      } catch (error) {
        console.error(`Unable to save privacy contact for ${session.shop}:`, error);
      }

      // Bootstrap a bounded cache once per authorization. Subsequent changes
      // arrive through Shopify's orders/create and orders/updated webhooks.
      try {
        await bootstrapRecentOrders(admin, session.shop);
      } catch (error) {
        console.error(`Unable to bootstrap recent orders for ${session.shop}:`, error);
      }
    },
  },
});

export default shopify;
export const apiVersion = ApiVersion.April26;
export const addDocumentResponseHeaders = shopify.addDocumentResponseHeaders;
export const authenticate = shopify.authenticate;
export const unauthenticated = shopify.unauthenticated;
export const login = shopify.login;
export const registerWebhooks = shopify.registerWebhooks;
export const sessionStorage = shopify.sessionStorage;
