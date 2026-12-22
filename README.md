# MCP Server for Bring! Shopping

[![npm version](https://img.shields.io/npm/v/bring-mcp)](https://www.npmjs.com/package/bring-mcp)
[![Monthly npm downloads](https://img.shields.io/npm/dm/bring-mcp)](https://www.npmjs.com/package/bring-mcp)
[![Node.js CI](https://github.com/florianwittkamp/bring-mcp/actions/workflows/nodejs-ci.yml/badge.svg?branch=main)](https://github.com/florianwittkamp/bring-mcp/actions/workflows/nodejs-ci.yml)
[![Required Node.js version](https://img.shields.io/node/v/bring-mcp)](https://nodejs.org/en/download)
[![License](https://img.shields.io/npm/l/bring-mcp)](https://github.com/florianwittkamp/bring-mcp/blob/main/LICENSE)

![bring-mcp](./assets/header.jpg)

Manage Bring! shopping lists with MCP tools. Ask your assistant to add groceries, check off purchases or read a list. Run the server locally over STDIO or use the [Home Assistant app](#-home-assistant-os) to connect **Home Assistant Assist**, **ChatGPT or Codex via the OpenAI Secure MCP Tunnel**, or both.

The server integrates the `bring-shopping` npm package for Bring! API access and uses the MCP TypeScript SDK server package to provide an MCP-compliant interface.

> **Disclaimer:**  
> This is a personal project. I am not affiliated with Bring! Labs AG in any way.  
> This project uses an **unofficial Bring! API**, which may change or be blocked at any time.  
> This could cause the MCP server to stop functioning without prior notice.

---

## 🏠 Home Assistant OS

The [Bring MCP app](https://github.com/florianwittkamp/home-assistant-apps/tree/main/bring-mcp) keeps the server running on Home Assistant OS when your computer is off. Choose either connection or enable both with the same Bring! account.

| Connection            | Setup                                                                                                                                                                                                       |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home Assistant Assist | Enable Assist, add the internal MCP endpoint to the Model Context Protocol Client integration and select **Bring! Shopping Lists** in your AI conversation agent’s tools. No tunnel credentials are needed. |
| ChatGPT or Codex      | Enable the OpenAI Secure MCP Tunnel and enter the tunnel ID and runtime API key. The app connects outbound.                                                                                                 |

Neither connection requires opening a router port.

[![Add the app repository to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fflorianwittkamp%2Fhome-assistant-apps)

Install **Bring MCP** from the app store, then follow the [Home Assistant configuration guide](https://github.com/florianwittkamp/home-assistant-apps/blob/main/bring-mcp/DOCS.md). If you already run a tunnel client with the same tunnel ID, stop it before enabling that tunnel in the app.

---

## 🧩 Recommended Claude Desktop Configuration

To use this server in Claude Desktop via `npx`, insert the following into your `claude_desktop_config.json` file:

```json
{
  "mcpServers": {
    "bring-mcp": {
      "command": "npx",
      "args": ["-y", "bring-mcp@latest"],
      "env": {
        "BRING_EMAIL": "your_bring_email@example.com",
        "BRING_PASSWORD": "YOUR_BRING_PASSWORD_HERE"
      }
    }
  }
}
```

This is the recommended and most portable configuration. It ensures you always use the latest version published to npm without needing local installation.

---

## 💬 Using with ChatGPT via OpenAI Secure MCP Tunnel

[OpenAI Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) lets ChatGPT reach this STDIO server without exposing it through a public endpoint. The tunnel client itself is provided as a downloadable binary, while `bring-mcp` can still be launched through `npx` without a local checkout or installation.

### Prerequisites

- A Node.js runtime matching the `engines` field in [package.json](package.json), including `npm`/`npx`
- ChatGPT developer-mode access
- `Tunnels Read + Use` permissions in the relevant OpenAI Platform organization
- A tunnel ID and runtime API key from [OpenAI Platform tunnel settings](https://platform.openai.com/settings/organization/tunnels)
- The `tunnel-client` binary, available from the download link in the tunnel settings

When creating the tunnel, associate it with the ChatGPT workspace in which you want to use Bring. Otherwise, it will not appear when creating the ChatGPT connection.

### Configure and run the tunnel

Export the tunnel API key and your Bring! credentials in the shell that will run `tunnel-client`:

```bash
export CONTROL_PLANE_API_KEY="sk-..."
export BRING_EMAIL="your_bring_email@example.com"
export BRING_PASSWORD="YOUR_BRING_PASSWORD_HERE"
```

Create a tunnel profile that starts the latest published `bring-mcp` package through `npx`:

```bash
tunnel-client init \
  --sample sample_mcp_stdio_local \
  --profile bring-mcp \
  --tunnel-id tunnel_0123456789abcdef0123456789abcdef \
  --mcp-command "npx -y bring-mcp@latest"
```

Validate the configuration, then start the tunnel:

```bash
tunnel-client doctor --profile bring-mcp --explain
tunnel-client run --profile bring-mcp
```

Keep this process running while using the integration. The environment variables above are inherited by the `npx`-started MCP server.

### Connect the tunnel in ChatGPT

1. In ChatGPT, open **Settings → Security and login** and enable **Developer mode**.
2. Open [ChatGPT Plugins](https://chatgpt.com/plugins) and select the plus button to create a developer-mode app.
3. Enter a name and description, choose **Tunnel** under **Connection**, and select the tunnel created above (or enter its `tunnel_id`).
4. Create the connection and review the discovered Bring! tools.
5. Start a new chat, enable the Bring connection from the tools menu, and try a request such as “Show my Bring shopping lists.”

If ChatGPT cannot discover the server, make sure `tunnel-client run` is still active, rerun the `doctor` command, and verify that the tunnel is associated with the correct ChatGPT workspace. Secure MCP Tunnel is intended for private connections and developer-mode testing; publishing a public ChatGPT plugin requires a stable public HTTPS MCP endpoint.

---

## 💬 Example prompts

Once Bring! is connected, try these prompts in your MCP client. Replace “Home” with the name of one of your lists.

### Explore your lists

- “Show me my Bring! lists. Which one is my default?”
- “What’s left to buy on my Home list? Include quantities and notes.”
- “Is milk on my Home list or in the recently used items?”
- “Which recently used items are missing from my Home list? Suggest five to restock and wait for my approval.”

### Make changes

These prompts change your live list. For a safe trial, replace “Test” with the name of an existing test list that does not contain milk or apples.

1. “Add 1 liter of milk and 4 apples to my Test list.”
2. “On my Test list, change the milk quantity to 2 liters and keep any other notes.”
3. “I bought the milk and apples. Check off both on my Test list and tell me if either one was missing.”

## 🚀 Features

- **Automatic Authentication**: No manual login required - authentication happens automatically on first API call
- Exposes Bring! API functions as MCP tools:
  - 🧾 Load shopping lists
  - 🛒 Get and modify items (add, remove, move)
  - 📦 Batch operations (save multiple items, delete multiple items)
  - 🖼 Save/remove item images
  - 👥 Manage list users
  - 🎯 Get default shopping list UUID
  - 🌐 Load translations & catalog
  - 📨 Retrieve pending invitations
- Communicates via STDIO (for use with Claude Desktop or MCP Inspector)
- Supports both modern and legacy MCP clients
- Publishes tool titles, annotations, concrete input/output schemas, and machine-readable structured results
- Marks tool failures with `isError: true` so clients can distinguish them from successful calls
- Supports Bring! credentials via `.env` file or injected environment variables

### Available Tools

- **`loadLists`**: Load all shopping lists from Bring!
- **`getItems`**: Get all items from a specific shopping list
- **`getItemsDetails`**: Get details for items in a list
- **`saveItem`**: Save an item to a shopping list with optional specification
- **`updateItem`** replaces the entire specification (such as "2 L") of an existing pending item by exact name. Send an empty string to clear it.
- **`getShoppingHistory`** returns the recently used items in Bring! order, without timestamps or a complete purchase log.
- **`markMultipleItemsAsPurchased`** checks off pending items by exact name. Review the purchased, missing, failed and unprocessed names before retrying. Changes are sequential and not atomic.
- **`saveItemBatch`**: Save multiple items to a shopping list in one operation
- **`removeItem`**: Remove an item from a specific shopping list
- **`moveToRecentList`**: Move an item to the recently used items list
- **`deleteMultipleItemsFromList`**: Delete multiple items from a list by their names
- **`saveItemImage`**: Save an item image from base64-encoded image data (maximum decoded size: 5 MiB)
- **`removeItemImage`**: Remove an image from an item
- **`getAllUsersFromList`**: Get all users associated with a shopping list
- **`getUserSettings`**: Get settings for the authenticated user
- **`getDefaultList`**: Get the UUID of the default shopping list (use when user doesn't specify a list)
- **`loadTranslations`**: Load translations for the Bring! interface
- **`loadCatalog`**: Load the Bring! item catalog
- **`getPendingInvitations`**: Get pending invitations to join shopping lists

---

### Working with list changes

Use the exact article name from `getItems` for list changes. For both image tools, pass the `uuid` field from `getItemsDetails` as `itemId`.

Batch operations stop on the first request error. Check `success` and review `failed` and `unprocessed` before retrying. The `items`, `itemNames` or `purchased` arrays contain confirmed changes only. A timeout can leave the last change uncertain. Re-read the list before repeating it.

The server serializes changes to the same list within one client. Changes from another device can still occur between checking an item and updating it. If a configured default list disappears, select a list explicitly.

### Request handling

Each login or read attempt waits up to 15 seconds. The SDK may finish a timed-out login in the background. Reads and writes use a 15-second abort signal. Cancelling an MCP call skips queued changes and stops the remaining batch. Bring! may already have applied an in-flight change, so check the list before trying again. A 401 triggers one shared login and one retry. Reads can retry once after a 429, 502, 503 or 504. Each operation gets at most one retry.

## ⚙️ Setup and Installation

1. **Clone the repo (or obtain the files)**

2. **Navigate into the project directory:**

   ```bash
   cd path/to/bring-mcp
   ```

3. **Install dependencies:**

   ```bash
   npm install
   ```

4. **Create `.env` file (if not injecting ENV directly):**

   ```env
   BRING_EMAIL=your_email@example.com
   BRING_PASSWORD=your_password
   ```

5. **Build the project:**

   ```bash
   npm run build
   ```

6. **Make script executable (optional on Unix):**

   ```bash
   chmod +x build/src/index.js
   ```

---

## 🏃 Running the Server

Launch the MCP server with:

```bash
node build/src/index.js
```

If successful, you'll see: `MCP server for Bring! API v<version> is running on STDIO` (on `stderr`).

---

## 🧪 Testing with MCP Inspector

1. Ensure `npm run build` has been executed.
2. Ensure `.env` with valid credentials exists.
3. Run Inspector:

   ```bash
   npx @modelcontextprotocol/inspector node /ABS/PATH/bring-mcp/build/src/index.js
   ```

---

## 🧩 Claude Desktop Integration (Manual Local Setup)

Alternatively, if you prefer a locally built and installed version:

```json
{
  "mcpServers": {
    "mcp-bring": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/bring-mcp/build/src/index.js"],
      "env": {
        "BRING_EMAIL": "your_bring_email@example.com",
        "BRING_PASSWORD": "YOUR_BRING_PASSWORD_HERE"
      }
    }
  }
}
```

---

## 🔧 Development

### Testing

Run tests with:

```bash
npm run test
```

This command runs formatting, linting, and Jest tests with coverage reporting.

For CI testing:

```bash
npm run test:ci
```

### Building

Build the project:

```bash
npm run build
```

### Key Dependencies and Tools

- `@modelcontextprotocol/server`: MCP SDK server and STDIO protocol dispatcher
- `@modelcontextprotocol/client`: Development-only client used for end-to-end protocol compatibility tests
- `@modelcontextprotocol/inspector`: Run on demand with `npx` for testing and debugging MCP servers
- `bring-shopping`: Node.js wrapper for the Bring! API
- `zod`: For schema definition and validation
- `dotenv`: For managing environment variables

---

## ✅ Final Notes

- 🔒 Avoid committing your `.env` file.
- ♻️ `MAIL` and `PW` remain supported as deprecated aliases for existing installations.
- 🧼 Keep credentials out of version control.
- 🛠 MCP Inspector is invaluable for debugging.
- 🔄 Authentication is handled automatically - no manual login required.
- 📦 Use batch operations for efficiency when working with multiple items.

Happy coding with MCP and Bring! 🎉
