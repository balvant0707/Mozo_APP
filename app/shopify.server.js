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
      // Persist the OAuth credentials first. A shop-details query can fail when
      // scopes are missing or Shopify has a transient API error; it must not
      // prevent the install itself from being recorded.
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
        // Don't turn an otherwise valid Shopify authentication into a 500.
        // Keep the failure visible in server logs so DB/migration issues can be
        // diagnosed and corrected without losing the OAuth session.
        console.error(`Unable to persist shop ${session.shop} after auth:`, error);
        return;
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
