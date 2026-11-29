/**
 * Structured JSON Logger for Pravaah UPSC
 * Emits uniform JSON log lines for observability and auditability.
 * Includes a clean, pluggable Sentry hook.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

interface LogPayload {
  timestamp: string;
  level: LogLevel;
  message: string;
  context?: Record<string, any>;
  error?: {
    name?: string;
    message: string;
    stack?: string;
    code?: string | number;
  };
}

/**
 * Pluggable Sentry Integration Hook
 * Triggered automatically on error logs if SENTRY_DSN is configured.
 */
function sendToSentryHook(error: any, context?: Record<string, any>): void {
  const sentryDsn = process.env.SENTRY_DSN;
  if (!sentryDsn) {
    // Sentry is not configured. Log lines remain structured JSON.
    return;
  }

  try {
    // Dynamic hook for when @sentry/nextjs is installed
    // Example: Sentry.captureException(error, { extra: context });
    if (typeof (globalThis as any).__Sentry__ !== "undefined") {
      (globalThis as any).__Sentry__.captureException(error, { extra: context });
    }
  } catch {
    // Never crash application if Sentry hook encounters an issue
  }
}

function formatLog(level: LogLevel, message: string, meta?: Record<string, any>, err?: any): string {
  const payload: LogPayload = {
    timestamp: new Date().toISOString(),
    level,
    message,
    context: meta,
  };

  if (err) {
    payload.error = {
      name: err.name,
      message: err.message || String(err),
      stack: process.env.NODE_ENV !== "production" ? err.stack : undefined,
      code: err.code,
    };
  }

  return JSON.stringify(payload);
}

export const logger = {
  debug(message: string, context?: Record<string, any>) {
    if (process.env.NODE_ENV !== "production") {
      console.debug(formatLog("debug", message, context));
    }
  },

  info(message: string, context?: Record<string, any>) {
    console.log(formatLog("info", message, context));
  },

  warn(message: string, context?: Record<string, any>) {
    console.warn(formatLog("warn", message, context));
  },

  error(message: string, err?: any, context?: Record<string, any>) {
    console.error(formatLog("error", message, context, err));
    if (err) {
      sendToSentryHook(err, context);
    }
  },
};
