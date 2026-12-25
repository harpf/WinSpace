type Schema = Record<string, unknown>;
const GROUPS = ["tools", "powershell", "env", "tasks"];

/**
 * Schema of a profile: the one of winspace.yaml without the entries that only the project
 * has. With "removals", entries of groups may also be null, which removes them. The editor
 * needs that; WinSpace checks removals itself to give better messages.
 */
export function profileSchema(schema: Schema, { removals = false } = {}): Schema {
  const properties = Object.fromEntries(Object.entries(schema.properties as Record<string, Schema>).filter(([name]) => name !== "name" && name !== "space"));
  const orNull = (s: Schema): Schema => ({ anyOf: [{ type: "null", description: "Removes the entry of winspace.yaml." }, s] });
  const entries = (s: Schema): Schema => ({
    ...s,
    ...(typeof s.properties === "object" && { properties: Object.fromEntries(Object.entries(s.properties as Record<string, Schema>).map(([k, v]) => [k, orNull(entries(v))])) }),
    ...(typeof s.additionalProperties === "object" && { additionalProperties: orNull(s.additionalProperties as Schema) }),
  });
  return {
    ...schema,
    $id: "https://github.com/harpf/WinSpace/schema/winspace-profile.schema.json",
    title: "WinSpace profile",
    required: ["version"],
    properties: removals ? Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, GROUPS.includes(k) ? entries(v) : v])) : properties,
  };
}
