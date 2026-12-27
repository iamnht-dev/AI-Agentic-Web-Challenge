// The tools of a request, as the runtime sends them, for NoKey's prompt tests: one site
// tool, and the runtime's chat-widget tool that NoKey leaves out.
export const TOOLS = [
  {
    type: "function",
    function: {
      name: "website_add_to_cart",
      description: "Adds a quantity of one item to the order.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["id", "quantity"],
        properties: {
          id: {type: "string", enum: ["suon", "chay"], description: "Menu id."},
          quantity: {type: "integer", minimum: 1, maximum: 50},
          person: {type: "string", maxLength: 30, format: "x-name"},
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "render_cruse",
      description: "Chat widgets.",
      parameters: {type: "object"},
    },
  },
];
