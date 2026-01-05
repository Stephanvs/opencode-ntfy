/**
 * OpenCode ntfy notification plugin
 *
 * Sends notifications to ntfy.sh (or a self-hosted ntfy server) when
 * the agent needs input, requests permission, or encounters errors.
 *
 * Configuration file: ~/.config/opencode/opencode-ntfy.json
 * Example:
 * {
 *   "topic": "my-opencode-alerts",
 *   "server": "https://ntfy.sh",
 *   "token": "tk_xxx",
 *   "priority": 3,
 *   "events": {
 *     "idle": true,
 *     "permission": true,
 *     "error": true
 *   }
 * }
 */

import type { Plugin } from "@opencode-ai/plugin"
import { readFileSync, existsSync } from "fs"
import { join } from "path"
import { homedir } from "os"

interface NtfyConfig {
  topic: string | null
  server: string
  token: string | null
  priority: number
  events: {
    idle: boolean
    permission: boolean
    error: boolean
  }
}

interface NtfyNotification {
  message: string
  title?: string
  priority?: number
  tags?: string[]
}

const DEFAULT_CONFIG: NtfyConfig = {
  topic: null,
  server: "https://ntfy.sh",
  token: null,
  priority: 3,
  events: {
    idle: true,
    permission: true,
    error: true,
  },
}

const CONFIG_PATH = join(homedir(), ".config", "opencode", "opencode-ntfy.json")

interface LoadConfigResult {
  config: NtfyConfig
  warning: string | null
}

function loadConfig(): LoadConfigResult {
  if (!existsSync(CONFIG_PATH)) {
    return {
      config: DEFAULT_CONFIG,
      warning: `Config file not found at ${CONFIG_PATH}. Create it with at least: {"topic": "your-topic"}`,
    }
  }

  try {
    const fileContent = readFileSync(CONFIG_PATH, "utf-8")
    const userConfig = JSON.parse(fileContent)

    const config: NtfyConfig = {
      topic: userConfig.topic ?? DEFAULT_CONFIG.topic,
      server: userConfig.server ?? DEFAULT_CONFIG.server,
      token: userConfig.token ?? DEFAULT_CONFIG.token,
      priority:
        typeof userConfig.priority === "number" &&
        userConfig.priority >= 1 &&
        userConfig.priority <= 5
          ? userConfig.priority
          : DEFAULT_CONFIG.priority,
      events: {
        idle: userConfig.events?.idle ?? DEFAULT_CONFIG.events.idle,
        permission:
          userConfig.events?.permission ?? DEFAULT_CONFIG.events.permission,
        error: userConfig.events?.error ?? DEFAULT_CONFIG.events.error,
      },
    }

    if (!config.topic) {
      return {
        config,
        warning: `"topic" is required in ${CONFIG_PATH}. Add: {"topic": "your-topic"}`,
      }
    }

    return { config, warning: null }
  } catch (e) {
    return {
      config: DEFAULT_CONFIG,
      warning: `Failed to parse ${CONFIG_PATH}: ${e instanceof Error ? e.message : "unknown error"}`,
    }
  }
}

export const NtfyNotifyPlugin: Plugin = async ({ client, directory }) => {
  const { config, warning } = loadConfig()
  const projectName = directory.split("/").pop() || "unknown"

  const log = async (level: "warn" | "error", message: string) => {
    await client.app.log({
      body: {
        service: "opencode-ntfy",
        level,
        message,
      },
    })
  }

  const notify = async (options: NtfyNotification) => {
    if (!config.topic) {
      if (warning) {
        await log("warn", warning)
      }
      return
    }

    const url = `${config.server}/${config.topic}`
    const headers: Record<string, string> = {}

    if (options.title) {
      headers["Title"] = options.title
    }

    if (options.priority) {
      headers["Priority"] = String(options.priority)
    }

    if (options.tags && options.tags.length > 0) {
      headers["Tags"] = options.tags.join(",")
    }

    if (config.token) {
      headers["Authorization"] = `Bearer ${config.token}`
    }

    try {
      await fetch(url, {
        method: "POST",
        headers,
        body: options.message,
      })
    } catch (e) {
      await log(
        "error",
        `Notification failed: ${e instanceof Error ? e.message : "unknown error"}`
      )
    }
  }

  return {
    event: async ({ event }) => {
      switch (event.type) {
        case "session.idle":
          if (config.events.idle) {
            await notify({
              message: "Agent finished and needs input",
              title: `${projectName}: Waiting for input`,
              priority: config.priority,
              tags: ["speech_balloon", "opencode"],
            })
          }
          break

        case "permission.updated": {
          if (config.events.permission) {
            await notify({
              message: "Permission required",
              title: `${projectName}: Permission needed`,
              priority: Math.min(config.priority + 1, 5),
              tags: ["warning", "lock", "opencode"],
            })
          }
          break
        }

        case "session.error":
          if (config.events.error) {
            await notify({
              message: "An error occurred in the session",
              title: `${projectName}: Error`,
              priority: 5,
              tags: ["rotating_light", "x", "opencode"],
            })
          }
          break
      }
    },

    "permission.ask": async () => {
      if (config.events.permission) {
        await notify({
          message: "Permission required",
          title: `${projectName}: Permission needed`,
          priority: Math.min(config.priority + 1, 5),
          tags: ["warning", "lock", "opencode"],
        })
      }
    },
  }
}

export default NtfyNotifyPlugin
