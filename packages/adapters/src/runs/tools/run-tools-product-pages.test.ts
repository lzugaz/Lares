import { expect, it } from "vitest";
import { linksToOnePage } from "./run-tools-product-pages.js";

it.each([
  ["https://shop.example.test/products/mac-mth-80", true],
  ["https://shop.example.test/collections/knives/products/mac-mth-80", true],
  ["https://shop.example.test/Misen-Chef/dp/B0123?keywords=chef+knife", true],
  ["https://shop.example.test/?product_id=40", true],
  ["https://shop.example.test/", false],
  ["https://shop.example.test/en-us", false],
  ["https://shop.example.test/s?k=chef+knife", false],
  ["https://shop.example.test/search?q=mac+knife", false],
  ["https://shop.example.test/sch/i.html?_nkw=knife", false],
  ["https://shop.example.test/?s=knife", false],
  ["https://shop.example.test/collections/knives", false],
  ["https://shop.example.test/category", false],
])("tells one item's page from a listing: %s", (href, expected) =>
  expect(linksToOnePage(href)).toBe(expected),
);
