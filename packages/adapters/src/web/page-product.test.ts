import { expectLinearTime } from "@lares/contracts/test-timing";
import { describe, expect, it } from "vitest";
import { pageProduct } from "./page-product.js";

const URL = "https://shop.example.test/knives/chef";
const jsonLd = (data: unknown) =>
  `<html><head><script type="application/ld+json">${JSON.stringify(data)}</script></head></html>`;
const knife = {
  "@type": "Product",
  name: "Chef's knife",
  image: ["//images.example.test/knife.jpg", { "@type": "ImageObject", url: "/side.jpg" }],
  offers: {
    "@type": "Offer",
    price: "89.00",
    priceCurrency: "USD",
    availability: "https://schema.org/InStock",
  },
  aggregateRating: { ratingValue: "9.2", bestRating: 10, reviewCount: "210" },
};

describe("pageProduct", () => {
  it("reads photo, price, stock and rating from a product's JSON-LD", () => {
    expect(pageProduct(jsonLd({ "@graph": [{ "@type": "BreadcrumbList" }, knife] }), URL)).toEqual({
      name: "Chef's knife",
      price: "$89.00",
      inStock: true,
      rating: 4.6,
      reviews: 210,
      images: ["https://images.example.test/knife.jpg", "https://shop.example.test/side.jpg"],
    });
  });

  it("states a range when a product's variants differ, and no price it cannot read", () => {
    const variant = (price: unknown, priceCurrency = "EUR") => ({
      "@type": "Product",
      offers: { "@type": "Offer", price, priceCurrency },
    });
    const group = (...hasVariant: unknown[]) =>
      pageProduct(jsonLd({ ...knife, "@type": "ProductGroup", offers: undefined, hasVariant }), URL)
        ?.price;
    expect(group(variant(20), variant("35.50"))).toBe("€20.00 – €35.50");
    expect(group(variant(20), variant(35, "USD"))).toBeUndefined();
    expect(group(variant("1,299"))).toBeUndefined();
  });

  it("falls back to Open Graph tags on a product page", () => {
    expect(
      pageProduct(
        `<meta property="og:type" content="product"><meta property='og:title' content='Paring &amp; peeling set'>
         <meta content="http://cdn.example.test/set.jpg?w=1&amp;h=2" property="og:image">
         <meta property="product:price:amount" content="24.95"><meta property="product:price:currency" content="GBP">`,
        URL,
      ),
    ).toEqual({
      name: "Paring & peeling set",
      price: "£24.95",
      images: ["https://cdn.example.test/set.jpg?w=1&h=2"],
    });
  });

  it("reads nothing from a page about several products or none", () => {
    const article =
      '<meta property="og:type" content="article"><meta property="og:image" content="https://news.example.test/hero.jpg">';
    expect(pageProduct(article, URL)).toBeUndefined();
    expect(pageProduct(jsonLd([knife, { ...knife, name: "Bread knife" }]), URL)).toBeUndefined();
    expect(pageProduct(jsonLd({ "@type": "WebPage", isRelatedTo: knife }), URL)).toBeUndefined();
  });

  it("stays quick on markup that never closes", () => {
    expectLinearTime(() => {
      pageProduct('<script type="application/ld+json">'.repeat(100_000), URL);
      pageProduct("<meta ".repeat(500_000), URL);
      pageProduct(`<meta ${"a".repeat(2_000_000)}>`, URL);
    });
  });
});
