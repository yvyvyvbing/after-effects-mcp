/**
 * 极简 JSON Schema 校验器（够用即止，避免引入第三方依赖，保证离线可运行）。
 * 支持：type / required / enum / minimum / maximum / minItems / maxItems /
 *       items / properties / additionalProperties / pattern
 */

const TYPE_CHECKS = {
  string: (v) => typeof v === "string",
  number: (v) => typeof v === "number" && Number.isFinite(v),
  integer: (v) => Number.isInteger(v),
  boolean: (v) => typeof v === "boolean",
  array: (v) => Array.isArray(v),
  object: (v) => v !== null && typeof v === "object" && !Array.isArray(v),
  null: (v) => v === null,
};

function fail(path, message) {
  throw new Error(`参数 ${path || "(root)"} ${message}`);
}

export function validate(schema, value, path = "") {
  if (!schema) return;

  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const ok = types.some((t) => {
      const checker = TYPE_CHECKS[t];
      return checker ? checker(value) : true;
    });
    if (!ok) {
      fail(path, `类型错误，期望 ${types.join(" / ")}`);
    }
  }

  if (schema.enum && !schema.enum.includes(value)) {
    fail(path, `必须是 ${schema.enum.map((v) => JSON.stringify(v)).join(" / ")} 之一`);
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      fail(path, `不能小于 ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      fail(path, `不能大于 ${schema.maximum}`);
    }
  }

  if (typeof value === "string" && schema.pattern) {
    if (!new RegExp(schema.pattern).test(value)) {
      fail(path, `不匹配格式 ${schema.pattern}`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      fail(path, `至少需要 ${schema.minItems} 项`);
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      fail(path, `最多 ${schema.maxItems} 项`);
    }
    if (schema.items) {
      value.forEach((item, i) => validate(schema.items, item, `${path}[${i}]`));
    }
  }

  if (schema.type === "object" && value && typeof value === "object") {
    const props = schema.properties || {};
    for (const key of schema.required || []) {
      if (value[key] === undefined || value[key] === null) {
        fail(path ? `${path}.${key}` : key, "为必填项");
      }
    }
    for (const [key, sub] of Object.entries(props)) {
      if (value[key] !== undefined) {
        validate(sub, value[key], path ? `${path}.${key}` : key);
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in props)) {
          fail(path ? `${path}.${key}` : key, "不是可识别的参数");
        }
      }
    }
  }
}
