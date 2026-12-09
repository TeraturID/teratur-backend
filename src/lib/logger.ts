const REDACTED_KEYS = new Set([
  'authorization',
  'cookie',
  'password',
  'token',
  'refreshtoken',
  'accesstoken',
  'resettoken',
  'otpcode',
]);

const redactValue = (value: unknown, depth = 0): unknown => {
  if (depth > 5 || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (REDACTED_KEYS.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactValue(v, depth + 1);
    }
  }
  return out;
};

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const writeLog = (level: LogLevel, objOrMsg: unknown, msg?: string) => {
  const payload =
    typeof objOrMsg === 'string'
      ? { level, msg: objOrMsg, ts: new Date().toISOString() }
      : {
          level,
          ...(redactValue(objOrMsg) as Record<string, unknown>),
          ...(msg ? { msg } : {}),
          ts: new Date().toISOString(),
        };

  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
};

export const logger = {
  debug: (objOrMsg: unknown, msg?: string) => writeLog('debug', objOrMsg, msg),
  info: (objOrMsg: unknown, msg?: string) => writeLog('info', objOrMsg, msg),
  warn: (objOrMsg: unknown, msg?: string) => writeLog('warn', objOrMsg, msg),
  error: (objOrMsg: unknown, msg?: string) => writeLog('error', objOrMsg, msg),
};
