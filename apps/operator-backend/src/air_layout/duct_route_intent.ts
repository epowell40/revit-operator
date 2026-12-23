/** An explicit air-device hookup can omit the words duct and main.
 * Keep bare boxes out of unrelated service, annotation and controls work. */
export function deviceBoxHookup(message:string){
  const s=message.toLowerCase().replace(/[-_\u2010-\u2015]+/g," ").replace(/\s+/g," ");
  if(/\b(?:no (?:edits?|changes?|writes?)|do not|don['’]t|never|without (?:making changes|editing|connecting)|read only|review only|plan only|check|verify|audit|trace|inspect|count|review|report|show|how|whether|disconnect\w*|pipes?|piping|(?:h|hh|ch|dh|c)w[rs]?|water|hydronic\w*|reheat|coils?|plumbing|controls?|stats?|thermostats?|wiring|wire|electrical|junction|outlet box|pull box|circuits?|conduits?|power|lighting|data|bas|bms|schedules?|tags?|labels?|parameters?|fire alarm)\b/.test(s))return false;
  return s.split(/[.?!;]/).some(q=>
    /\b(?:reconnect|connect|hook up|tie in(?:to)?|hook [^.;!?]{1,72} up|get [^.;!?]{1,90} (?:re)?connected)\b/.test(q)&&
    /\b(?:air devices?|diffusers?|grilles?|supply registers?)\b/.test(q)&&
    /\b(?:vavs?|atus?|terminal units?|box(?:es)?)\b/.test(q));
}

/** Select advice for an air path, never authority to change a model. */
export function ductRouteIntent(message:string){
  const s=message.toLowerCase().replace(/[-_\u2010-\u2015]+/g," ").replace(/\s+/g," ");
  if(deviceBoxHookup(s))return true;
  const scope=/\b(?:ducts?|ductwork|air distribution|air mains?|(?:supply|return|exhaust) air(?: mains?| trunks?| branches| risers?)?)\b/.test(s);
  const outlet=/\b(?:(?:supply|return|exhaust)(?: air)? (?:devices?|vents?|outlets?)|air outlets?)\b/.test(s);
  const air=outlet||/\b(?:diffusers?|grilles?|registers?|air devices?|vavs?|air handler|ahu|air terminals?|takeoffs?|cfm)\b/.test(s);
  const path=/\b(?:mains?|risers?|branches|trunks?|roof|shafts?|plenums?|takeoffs?|drops?)\b/.test(s);
  const side=/\b(?:returns?|exhausts?|supply|supplies)\b/.test(s);
  const otherSystem=/\b(?:hydronics?|(?:h|hh|ch|c|dh)w[rs]?|domestic|reheat|coils?|pumps?|plumbing|pip(?:es?|ing)|refrigerant|steam|(?:heating|cooling|chilled|hot|cold) water|gas|drains?|electrical|power|switchgear|receptacles?|panels?|circuits?)\b/;
  // A separate clash or protection instruction must not hide a request for
  // air distribution. Require a routing clause independent of pipe duties
  // and a distinct air outlet in the request. A VAV alone can mean its coil.
  const airBranch=/\b(?:diffusers?|grilles?|registers?|air devices?)\b/.test(s)
    && s.split(/[.!?;]|\b(?:avoid(?:ing)?|clear of|without moving|stay away from|keep clear of)\b/).some(part=>
      !otherSystem.test(part)&&/\b(?:supply|returns?|exhaust) (?:mains?|trunks?|branches|risers?|takeoffs?|drops?)\b/.test(part)&&
      /\b(?:connect\w*|hook|tie|pick up|lay ?out|distribut\w*|re ?rout\w*|rout\w*|re ?siz\w*|size|extend|finish\w*|complete)\b/.test(part));
  const piping=otherSystem.test(s)&&!airBranch;
  const paired=/\b(?:returns? and exhausts?|exhausts? and returns?)\b/.test(s);
  const slot=/\b(?:linear )?slot diffusers?\b/.test(s);
  if(!scope&&!paired&&!slot&&(!air||!path&&!side||piping))return false;
  if(!scope&&!paired&&!side&&!outlet&&!/\b(?:grilles?|diffusers?|air devices?|air terminals?|vavs?)\b/.test(s))return false;
  if(/\b(?:count|tag|insulate|color|print|rename|schedule|air ?flow|balance) only\b/.test(s))return false;
  // An air outlet without a path is often described as an unfed load.
  // Do not infer a duct routing job from a generic request to feed equipment.
  if((scope||air)&&!piping&&/\b(?:feed(?:s|ing)?|fed|unfed|suppl(?:y|ied|ying) from)\b/.test(s)
    && (path||/\b(?:with(?:out)? (?:any )?air|unserved|unfed|ducts?|ductwork)\b/.test(s)))return true;
  return /\b(?:connect\w*|hook (?:them |it )?up|tie (?:them |it )?in|pick up|lay ?out|distribut\w*|re ?rout\w*|rout\w*|branches|friction|re ?siz\w*|size|sizing|straighten|doubl\w* back|backtrack\w*|reductions?|extend|finish\w*|complete|orient|flip|working back|gets? back)\b/.test(s);
}
