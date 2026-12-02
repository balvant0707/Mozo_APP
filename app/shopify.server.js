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
        throw new Error(`Unable to load shop details: ${errors.map(({ message }) => message).join(", ")}`);
      }

      const shopDetails = data?.shop;
      await prisma.shop.upsert({
        where: { shop: session.shop },
        create: {
          shop: session.shop,
          accessToken: session.accessToken,
          installed: true,
          status: "installed",
          email: shopDetails?.email ?? null,
          contactEmail: shopDetails?.contactEmail ?? null,
          name: shopDetails?.name ?? null,
          country: shopDetails?.billingAddress?.country ?? null,
          city: shopDetails?.billingAddress?.city ?? null,
          currency: shopDetails?.currencyCode ?? null,
          phone: shopDetails?.billingAddress?.phone ?? null,
          primaryDomain: shopDetails?.primaryDomain?.host ?? null,
          plan: shopDetails?.plan?.displayName ?? null,
          uninstalledAt: null,
        },
        update: {
          accessToken: session.accessToken,
          installed: true,
          status: "installed",
          email: shopDetails?.email ?? undefined,
          contactEmail: shopDetails?.contactEmail ?? undefined,
          name: shopDetails?.name ?? undefined,
          country: shopDetails?.billingAddress?.country ?? undefined,
          city: shopDetails?.billingAddress?.city ?? undefined,
          currency: shopDetails?.currencyCode ?? undefined,
          phone: shopDetails?.billingAddress?.phone ?? undefined,
          primaryDomain: shopDetails?.primaryDomain?.host ?? undefined,
          plan: shopDetails?.plan?.displayName ?? undefined,
          uninstalledAt: null,
        },
      });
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
