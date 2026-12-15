const MUTATION_VERB_SOURCE = [
  "add", "adjust", "align", "annotate", "apply", "assign", "attach", "change", "clear", "configure", "connect", "convert", "copy", "create", "crop",
  "cut", "delete", "demolish", "detach", "dimension", "disable", "disconnect", "draft", "draw", "duplicate", "edit", "enable", "enter", "export", "extend", "fill", "filter", "fix",
  "group", "hide", "import", "increase", "insert", "isolate", "join", "link", "load", "lock", "make", "match", "mirror",
  "modify", "move", "offset", "pin", "place", "plot", "print", "purge", "reduce", "rehost", "reload", "remove", "rename", "replace", "reset", "restore", "revert",
  "resize", "rotate", "route", "run", "scale", "set", "sort", "split", "step", "swap", "sync", "tag", "trim", "unhide", "unload",
  "unlock", "unpin", "update", "write"
].join("|");

const MUTATION_VERB = new RegExp("\\b(?:" + MUTATION_VERB_SOURCE + ")\\b");

/** A prohibition extends across a coordinated list, but not a new command.
 * Keep the original request elsewhere; this is only affirmative-intent input. */
export function withoutProhibitedActionLists(userText: string): string {
  return userText.replace(/\b(?:do\s+not|don't|dont|never)\s+(?:(?:actually|ever)\s+)?(?:print|launch|modify|change|edit|delete|remove|create|add|place|move|save|close|open|reopen|export)\b(?:(?!\b(?:but|however|then)\b)[^.!?;\n])*/gi, " ");
}

export function hasExplicitMutationVerb(userText: string | null | undefined): boolean {
  const text = `${userText || ""}`.toLowerCase()
    // These bounded noun phrases describe an observed property. Preserve
    // imperative "scale it/the view/to ..." and any separate mutation verb.
    .replace(/\b(?:its|their|the|current|existing|view|drawing)\s+(?:name\s+and\s+)?scale\b(?!\s+(?:it|them|this|that|these|those|the|to|by)\b)/g, " ")
    .replace(/\b(?:name|number|type)\s+and\s+scale\b(?!\s+(?:it|them|this|that|these|those|the|to|by)\b)/g, " ");
  return MUTATION_VERB.test(text)
    || /\b(?:clean\s+up|correct|fill\s+(?:in|out)|mark|populate|put|relocate|renumber|reroute|rework|revise|turn\s+(?:off|on))\b/.test(text);
}

export function hasAffirmativeMutationVerb(userText: string): boolean {
  // A requested property and a request to set that property have different
  // effects. Only remove the noun phrase, never a neighboring instruction.
  const remaining = withoutProhibitedActionLists(userText.replace(/[‘’]/g, "'"))
    .replace(/\b(?:check|look|search|scan)\s+for\s+duplicate\b/gi, " ")
    .replace(/\b(?:what|which)\s+(?:is\s+)?(?:(?:the|its|this|that|current|active|selected|view's)\s+){0,4}(?:mark|scale|filter|crop)\b(?=\s+(?:of|on|in|for|is|does|do)\b|\s*[?.!,;]|$)/gi, " ");
  return hasExplicitMutationVerb(remaining) || /\bturn\s+(?:it|them|this|that|these|those)\s+(?:on|off)\b/i.test(remaining);
}

/** A conceptual question does not consume a separate instruction to act. */
export function hasLaterEditInstruction(text: string): boolean {
  return text.split(/[?!;]|\.(?=\s)|\b(?:then|otherwise|but)\s+|,\s+(?=(?:please|could you|can you)\s+)/i)
    .slice(1).some(part => !/^\s*(?:what|which|how|why|explain|should (?:i|we))\b/i.test(part)
      && hasAffirmativeMutationVerb(part));
}

export function withoutAdjectivalOpenDocumentState(text: string): string {
  // "the open Revit model" and "the open Snowdon Towers Sample HVAC model"
  // describe the current model; neither is an imperative to open another
  // document. Likewise, "which model is open" and "the project is already
  // open" describe or ask about state rather than authorizing a lifecycle
  // mutation. Strip both forms before applying the deliberately broad
  // lifecycle-command grammar.
  return text
    // Preserve the document subject and remove only the state predicate.
    // A later "open", "save" or "close" remains an independent command.
    .replace(/\b((?:what|which)\s+(?:revit\s+)?(?:model|project|document)(?:\s+and\s+(?:the\s+)?(?:(?:active|current)\s+)?view)?\s+(?:are|is|do\s+(?:i|we|you)\s+have)\s+(?:(?:already|currently|presently)\s+)?)open\b/gi, "$1")
    .replace(/\b(is\s+(?:there\s+)?(?:(?:the|my|our|this|that|an?)\s+)?(?:revit\s+)?(?:model|project|document)\s+(?:(?:currently|already)\s+)?)open\b/gi, "$1")
    .replace(
      /\b(?:the|this|that|an?|current(?:ly)?|already|presently)\s+open\s+(?:revit\s+)?(?:model|project|document)\b/gi,
      " "
    )
    .replace(
      /\b(?:the|this|that|an?|current(?:ly)?|already|presently)\s+open\s+(?:(?:(?!\b(?:open|reopen|close|save)\b)[^.!?;\n]){0,120}?\s+)?(?:model|project|document)\b/gi,
      " "
    )
    .replace(
      /\b(?:(?:which|what|the|this|that|current|active)\s+)?(?:(?:revit\s+)?(?:model|project|document))\s+(?:is|was|remains?|appears?|looks?)\s+(?:already\s+|currently\s+|presently\s+)?open\b/gi,
      " "
    );
}
