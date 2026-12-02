#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema, } from "@modelcontextprotocol/sdk/types.js";
import axios from "axios";
import { createServer as createHttpServer } from "node:http";
// Etsy API configuration
const ETSY_API_BASE = "https://openapi.etsy.com/v3";
const API_KEY = process.env.ETSY_API_KEY;
const SHARED_SECRET = process.env.ETSY_SHARED_SECRET;
if (!API_KEY) {
    console.error("Error: ETSY_API_KEY environment variable is required");
    process.exit(1);
}
// Since February 2026 Etsy rejects requests whose x-api-key is not "keystring:shared_secret".
if (!SHARED_SECRET) {
    console.error("Error: ETSY_SHARED_SECRET environment variable is required");
    process.exit(1);
}
// Create axios instance with default config
const etsyClient = axios.create({
    baseURL: ETSY_API_BASE,
    headers: {
        "x-api-key": `${API_KEY}:${SHARED_SECRET}`,
    },
});
// Define available tools
const TOOLS = [
    {
        name: "search_listings",
        description: "Search for active listings on Etsy. Returns product listings matching the search criteria.",
        inputSchema: {
            type: "object",
            properties: {
                keywords: {
                    type: "string",
                    description: "Search keywords to find listings",
                },
                limit: {
                    type: "number",
                    description: "Number of results to return (1-100, default: 25)",
                    minimum: 1,
                    maximum: 100,
                },
                offset: {
                    type: "number",
                    description: "Pagination offset (default: 0)",
                    minimum: 0,
                },
                min_price: {
                    type: "number",
                    description: "Minimum price in USD",
                },
                max_price: {
                    type: "number",
                    description: "Maximum price in USD",
                },
                sort_on: {
                    type: "string",
                    description: "Sort results by",
                    enum: ["created", "price", "updated", "score"],
                },
                sort_order: {
                    type: "string",
                    description: "Sort order",
                    enum: ["asc", "desc", "ascending", "descending"],
                },
            },
            required: ["keywords"],
        },
    },
    {
        name: "get_listing_details",
        description: "Get detailed information about a specific Etsy listing by its ID.",
        inputSchema: {
            type: "object",
            properties: {
                listing_id: {
                    type: "number",
                    description: "The numeric ID of the listing",
                },
                includes: {
                    type: "array",
                    items: {
                        type: "string",
                        enum: ["Shop", "Images", "User", "Videos", "Inventory"],
                    },
                    description: "Additional data to include (Shop, Images, User, Videos, Inventory)",
                },
            },
            required: ["listing_id"],
        },
    },
    {
        name: "get_shop",
        description: "Get an Etsy shop, including its sales and review counts, by shop_id (as returned on listings) or by exact shop_name. Give one of the two.",
        inputSchema: {
            type: "object",
            properties: {
                shop_id: {
                    type: "number",
                    description: "The numeric ID of the shop",
                },
                shop_name: {
                    type: "string",
                    description: "The exact name of the shop, as in etsy.com/shop/<name>",
                },
            },
        },
    },
    {
        name: "get_shop_listings",
        description: "Get all active listings from a specific Etsy shop.",
        inputSchema: {
            type: "object",
            properties: {
                shop_id: {
                    type: "number",
                    description: "The numeric ID of the shop",
                },
                limit: {
                    type: "number",
                    description: "Number of results to return (1-100, default: 25)",
                    minimum: 1,
                    maximum: 100,
                },
                offset: {
                    type: "number",
                    description: "Pagination offset (default: 0)",
                    minimum: 0,
                },
                sort_on: {
                    type: "string",
                    description: "Sort results by",
                    enum: ["created", "price", "updated", "score"],
                },
                sort_order: {
                    type: "string",
                    description: "Sort order",
                    enum: ["asc", "desc", "ascending", "descending"],
                },
            },
            required: ["shop_id"],
        },
    },
    {
        name: "search_shops",
        description: "Search for Etsy shops by name or keywords.",
        inputSchema: {
            type: "object",
            properties: {
                shop_name: {
                    type: "string",
                    description: "Shop name to search for",
                },
                limit: {
                    type: "number",
                    description: "Number of results to return (1-100, default: 25)",
                    minimum: 1,
                    maximum: 100,
                },
                offset: {
                    type: "number",
                    description: "Pagination offset (default: 0)",
                    minimum: 0,
                },
            },
            required: ["shop_name"],
        },
    },
    {
        name: "get_shop_reviews",
        description: "Get reviews for a specific Etsy shop.",
        inputSchema: {
            type: "object",
            properties: {
                shop_id: {
                    type: "number",
                    description: "The numeric ID of the shop",
                },
                limit: {
                    type: "number",
                    description: "Number of results to return (1-100, default: 25)",
                    minimum: 1,
                    maximum: 100,
                },
                offset: {
                    type: "number",
                    description: "Pagination offset (default: 0)",
                    minimum: 0,
                },
                min_created: {
                    type: "number",
                    description: "Unix timestamp for minimum review creation date",
                },
                max_created: {
                    type: "number",
                    description: "Unix timestamp for maximum review creation date",
                },
            },
            required: ["shop_id"],
        },
    },
];
// Demand signals are passed through exactly as Etsy returns them; a field Etsy omits stays absent.
function formatPrice(listing) {
    return listing.price?.amount
        ? `${listing.price.amount / listing.price.divisor} ${listing.price.currency_code}`
        : "N/A";
}
function mapListing(listing) {
    return {
        listing_id: listing.listing_id,
        title: listing.title,
        description: listing.description,
        price: formatPrice(listing),
        url: listing.url,
        shop_id: listing.shop_id,
        quantity: listing.quantity,
        state: listing.state,
        created: listing.created_timestamp,
        updated: listing.updated_timestamp,
        tags: listing.tags,
        num_favorers: listing.num_favorers,
        views: listing.views,
    };
}
function mapShop(shop) {
    return {
        shop_id: shop.shop_id,
        shop_name: shop.shop_name,
        title: shop.title,
        url: shop.url,
        currency_code: shop.currency_code,
        is_vacation: shop.is_vacation,
        created_timestamp: shop.created_timestamp,
        listing_active_count: shop.listing_active_count,
        transaction_sold_count: shop.transaction_sold_count,
        review_count: shop.review_count,
        review_average: shop.review_average,
        num_favorers: shop.num_favorers,
    };
}
// Tool handlers
async function searchListings(args) {
    const params = {
        keywords: args.keywords,
        limit: args.limit || 25,
        offset: args.offset || 0,
    };
    if (args.min_price)
        params.min_price = args.min_price;
    if (args.max_price)
        params.max_price = args.max_price;
    if (args.sort_on)
        params.sort_on = args.sort_on;
    if (args.sort_order)
        params.sort_order = args.sort_order;
    const response = await etsyClient.get("/application/listings/active", {
        params,
    });
    return {
        count: response.data.count,
        results: response.data.results.map(mapListing),
    };
}
async function getListingDetails(args) {
    const includes = args.includes?.join(",") || "";
    const params = includes ? { includes } : {};
    const response = await etsyClient.get(`/application/listings/${args.listing_id}`, { params });
    const listing = response.data;
    return {
        ...mapListing(listing),
        materials: listing.materials,
        shipping_profile_id: listing.shipping_profile_id,
        shop: listing.shop ? mapShop(listing.shop) : undefined,
        images: listing.images?.map((img) => ({
            url_570xN: img.url_570xN,
            url_fullxfull: img.url_fullxfull,
            listing_image_id: img.listing_image_id,
        })),
        videos: listing.videos,
        inventory: listing.inventory,
    };
}
// Etsy's getShop takes only a numeric ID, so a name is resolved through findShops and must match exactly.
async function getShop(args) {
    if (args.shop_id) {
        const response = await etsyClient.get(`/application/shops/${args.shop_id}`);
        return { ...mapShop(response.data), announcement: response.data.announcement };
    }
    if (!args.shop_name) {
        throw new Error("Give shop_id or shop_name");
    }
    const response = await etsyClient.get("/application/shops", {
        params: { shop_name: args.shop_name, limit: 100 },
    });
    const wanted = String(args.shop_name).toLowerCase();
    const shop = response.data.results.find((s) => String(s.shop_name).toLowerCase() === wanted);
    if (!shop) {
        const names = response.data.results.slice(0, 10).map((s) => s.shop_name);
        throw new Error(`No shop named exactly "${args.shop_name}". Closest names: ${names.join(", ") || "none"}`);
    }
    return getShop({ shop_id: shop.shop_id });
}
// The public endpoint is /listings/active; /shops/{id}/listings needs an OAuth token with listings_r.
async function getShopListings(args) {
    const params = {
        limit: args.limit || 25,
        offset: args.offset || 0,
    };
    if (args.sort_on)
        params.sort_on = args.sort_on;
    if (args.sort_order)
        params.sort_order = args.sort_order;
    const response = await etsyClient.get(`/application/shops/${args.shop_id}/listings/active`, { params });
    return {
        count: response.data.count,
        results: response.data.results.map(mapListing),
    };
}
async function searchShops(args) {
    const params = {
        shop_name: args.shop_name,
        limit: args.limit || 25,
        offset: args.offset || 0,
    };
    const response = await etsyClient.get("/application/shops", { params });
    return {
        count: response.data.count,
        results: response.data.results.map(mapShop),
    };
}
async function getShopReviews(args) {
    const params = {
        limit: args.limit || 25,
        offset: args.offset || 0,
    };
    if (args.min_created)
        params.min_created = args.min_created;
    if (args.max_created)
        params.max_created = args.max_created;
    const response = await etsyClient.get(`/application/shops/${args.shop_id}/reviews`, { params });
    return {
        count: response.data.count,
        results: response.data.results.map((review) => ({
            shop_id: review.shop_id,
            listing_id: review.listing_id,
            rating: review.rating,
            review: review.review,
            created_timestamp: review.created_timestamp,
            updated_timestamp: review.updated_timestamp,
        })),
    };
}
// Create and configure an MCP server. HTTP mode is stateless and builds one per request.
function buildServer() {
    const server = new Server({
        name: "etsy-mcp-server",
        version: "1.0.0",
    }, {
        capabilities: {
            tools: {},
        },
    });
    // Register tool handlers
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
        tools: TOOLS,
    }));
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
        try {
            const { name, arguments: args } = request.params;
            switch (name) {
                case "search_listings":
                    return { content: [{ type: "text", text: JSON.stringify(await searchListings(args), null, 2) }] };
                case "get_listing_details":
                    return { content: [{ type: "text", text: JSON.stringify(await getListingDetails(args), null, 2) }] };
                case "get_shop":
                    return { content: [{ type: "text", text: JSON.stringify(await getShop(args), null, 2) }] };
                case "get_shop_listings":
                    return { content: [{ type: "text", text: JSON.stringify(await getShopListings(args), null, 2) }] };
                case "search_shops":
                    return { content: [{ type: "text", text: JSON.stringify(await searchShops(args), null, 2) }] };
                case "get_shop_reviews":
                    return { content: [{ type: "text", text: JSON.stringify(await getShopReviews(args), null, 2) }] };
                default:
                    throw new Error(`Unknown tool: ${name}`);
            }
        }
        catch (error) {
            const errorMessage = error.response?.data?.error || error.message;
            return {
                content: [{ type: "text", text: `Error: ${errorMessage}` }],
                isError: true,
            };
        }
    });
    return server;
}
// Streamable HTTP, stateless: no session IDs, so any request can be served by a fresh process (e.g. after scale to zero).
// MCP is served at /mcp; /healthz answers without calling Etsy. There is no caller authentication.
async function startHttp(port) {
    const httpServer = createHttpServer(async (req, res) => {
        const path = (req.url ?? "").split("?")[0];
        if (path === "/healthz") {
            res.writeHead(200, { "Content-Type": "text/plain" }).end("ok");
            return;
        }
        if (path !== "/mcp") {
            res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
            return;
        }
        if (req.method !== "POST") {
            // Stateless mode has no server-initiated stream (GET) or session to end (DELETE).
            res
                .writeHead(405, { "Content-Type": "application/json", Allow: "POST" })
                .end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }));
            return;
        }
        const server = buildServer();
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        res.on("close", () => {
            transport.close();
            server.close();
        });
        await server.connect(transport);
        await transport.handleRequest(req, res);
    });
    httpServer.listen(port, () => {
        console.error(`Etsy MCP Server running on streamable HTTP at :${port}/mcp`);
    });
}
// Start server
async function main() {
    const mode = process.env.TRANSPORT ?? "stdio";
    if (mode === "http") {
        const port = Number(process.env.PORT ?? "3000");
        await startHttp(port);
        return;
    }
    if (mode !== "stdio") {
        throw new Error(`Unknown TRANSPORT "${mode}": use "stdio" or "http"`);
    }
    const transport = new StdioServerTransport();
    await buildServer().connect(transport);
    console.error("Etsy MCP Server running on stdio");
}
main().catch((error) => {
    console.error("Fatal error:", error);
    process.exit(1);
});
//# sourceMappingURL=index.js.map