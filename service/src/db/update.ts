// Builds UpdateItem expressions from plain objects, with placeholder names for
// every attribute so reserved words (status, name, ...) need no special care.

export interface UpdateParts {
  UpdateExpression: string;
  ExpressionAttributeNames: Record<string, string>;
  ExpressionAttributeValues: Record<string, unknown>;
}

export function buildUpdate(opts: {
  set?: Record<string, unknown>;
  add?: Record<string, number>;
  remove?: string[];
}): UpdateParts {
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  let n = 0;
  const name = (attr: string) => {
    const p = `#u${n++}`;
    names[p] = attr;
    return p;
  };
  const value = (v: unknown) => {
    const p = `:u${n++}`;
    values[p] = v;
    return p;
  };

  const clauses: string[] = [];
  const set = Object.entries(opts.set ?? {}).filter(([, v]) => v !== undefined);
  if (set.length) clauses.push('SET ' + set.map(([k, v]) => `${name(k)} = ${value(v)}`).join(', '));
  const add = Object.entries(opts.add ?? {});
  if (add.length) clauses.push('ADD ' + add.map(([k, v]) => `${name(k)} ${value(v)}`).join(', '));
  if (opts.remove?.length) clauses.push('REMOVE ' + opts.remove.map(name).join(', '));
  if (!clauses.length) throw new Error('buildUpdate: nothing to update');

  return { UpdateExpression: clauses.join(' '), ExpressionAttributeNames: names, ExpressionAttributeValues: values };
}

/** Merges condition placeholders (which must not start with #u / :u) into update parts. */
export function withCondition(
  parts: UpdateParts,
  condition: string,
  names: Record<string, string> = {},
  values: Record<string, unknown> = {},
) {
  const allValues = { ...parts.ExpressionAttributeValues, ...values };
  return {
    UpdateExpression: parts.UpdateExpression,
    ExpressionAttributeNames: { ...parts.ExpressionAttributeNames, ...names },
    // DynamoDB rejects an empty ExpressionAttributeValues map.
    ...(Object.keys(allValues).length ? { ExpressionAttributeValues: allValues } : {}),
    ConditionExpression: condition,
  };
}
