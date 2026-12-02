import "@shopify/shopify-app-remix/adapters/node";
import {
  ApiVersion,
  AppDistribution,
  shopifyApp,
} from "@shopify/shopify-app-remix/server";
import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";
import prisma from "./db.server";

const shopify = shopifyApp({
  apiKey: process.env.SHOPIFY_API_KEY,
  apiSecretKey: process.env.SHOPIFY_API_SECRET || "",
  apiVersion: ApiVersion.January25,
  scopes: process.env.SCOPES?.split(","),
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

      // Shop profile fields are optional enrichment. Keep credentials saved
      // even if the Admin API request fails, and populate them when available.
      try {
        const response = await admin.graphql(`#graphql
          query ShopForAppRecord {
            shop {
              name
              email
              contactEmail
              primaryDomain { host }
              billingAddress { country city phone }
              currencyCode
              plan { displayName }
            }
          }
        `);
        const { data, errors } = await response.json();

        if (errors?.length) {
          console.error("Unable to load shop profile after install:", errors);
          return;
        }

        const shopDetails = data?.shop;
        if (!shopDetails) return;

        await prisma.shop.update({
          where: { shop: session.shop },
          data: {
            email: shopDetails.email ?? undefined,
            contactEmail: shopDetails.contactEmail ?? undefined,
            name: shopDetails.name ?? undefined,
            country: shopDetails.billingAddress?.country ?? undefined,
            city: shopDetails.billingAddress?.city ?? undefined,
            currency: shopDetails.currencyCode ?? undefined,
            phone: shopDetails.billingAddress?.phone ?? undefined,
            primaryDomain: shopDetails.primaryDomain?.host ?? undefined,
            plan: shopDetails.plan?.displayName ?? undefined,
          },
        });
      } catch (error) {
        console.error("Unable to load shop profile after install:", error);
      }
    },
  },
});

export default shopify;
export const apiVersion = ApiVersion.January25;
export const addDocumentResponseHeaders = shopify.addDocumentResponseHeaders;
export const authenticate = shopify.authenticate;
export const unauthenticated = shopify.unauthenticated;
export const login = shopify.login;
export const registerWebhooks = shopify.registerWebhooks;
export const sessionStorage = shopify.sessionStorage;
