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
      // Keep the Shopify session (used by PrismaSessionStorage) and the app's
      // shop record synchronized after OAuth/token exchange.
      const sessionData = {
        id: session.id,
        shop: session.shop,
        state: session.state,
        isOnline: session.isOnline,
        scope: session.scope ?? null,
        expires: session.expires ?? null,
        accessToken: session.accessToken,
        userId: session.onlineAccessInfo?.associated_user?.id
          ? BigInt(session.onlineAccessInfo.associated_user.id)
          : null,
        firstName: session.onlineAccessInfo?.associated_user?.first_name ?? null,
        lastName: session.onlineAccessInfo?.associated_user?.last_name ?? null,
        email: session.onlineAccessInfo?.associated_user?.email ?? null,
        accountOwner: session.onlineAccessInfo?.associated_user?.account_owner ?? false,
        locale: session.onlineAccessInfo?.associated_user?.locale ?? null,
        collaborator: session.onlineAccessInfo?.associated_user?.collaborator ?? false,
        emailVerified: session.onlineAccessInfo?.associated_user?.email_verified ?? false,
        refreshToken: session.refreshToken ?? null,
        refreshTokenExpires: session.refreshTokenExpires ?? null,
      };

      try {
        await prisma.$transaction([
          prisma.session.upsert({
            where: { id: session.id },
            create: sessionData,
            update: sessionData,
          }),
          prisma.shop.upsert({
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
          }),
        ]);
      } catch (error) {
        console.error(`Unable to persist shop/session for ${session.shop} after auth:`, error);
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
