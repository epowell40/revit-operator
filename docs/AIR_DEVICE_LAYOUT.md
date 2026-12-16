# Preliminary air device layout

Ask Operator to lay out supply diffusers and return or exhaust grilles for a room list. State whether you want a preliminary proposal or a review of existing service. This study returns proposed host coordinates, assumptions, product candidates and unresolved checks. It has no write effects.

> Lay out air devices in the four staff rooms. Use the issued balance and ceiling plan. Where the balance is missing, label the estimate. Give me center locations, types, airflows and what needs confirmation. Stop before editing.

## Assemble the inputs

1. Use `operator_survey_design` with `step: "sources"` then `rooms` to identify the actual document, phase, level and room IDs. Locate the project room air balance, device schedule and reflected ceiling plan. Reconcile room numbers with measured room IDs. Duplicated numbers, changed revisions and totals that combine streams need investigation.
2. Read `air_context` for one to four rooms. Include the host and relevant direct links as verified `[source, phase]` pairs in `overlays`. The original room source is included automatically. Door joins, workstations, patient beds, wet fixtures, lights, existing terminals and matching separator owners can inform the study. Review omissions, nested links, phase mapping and unbounded objects. A family box can be larger than the actual fixture. A common wall does not establish an opening.
3. Read `ceiling_context` for exactly those rooms, with the same source, level, phase and height. The height is a search extent. Only measured undersides can supply an elevation. Get grid centers and orientation from the RCP. Omit this read for a plan-only sketch. An unknown ceiling is distinct from confirmed exposed structure.
4. Read `air_catalog` in the host at the verified host level and phase. Page from offset zero until `next` is null. This includes loaded types without instances. Review measured fields, repeated marks, mounting, assembly, features and project-specific notes. Type names alone do not establish performance.
5. Run `operator_design_study` with `method: "air_layout"` and the completed operation IDs in the order above, excluding the discovery reads. Up to eight current reads are supported. For a single read use `readOperationId`. Use the method alone for the exact schema. For larger catalogs, inspect the complete inventory and use independently checked schedule rows with unbound IDs, or a scoped current authorized measurement. Never use a cut inventory as proof of absence.

## An example with linked rooms

The numeric IDs and operation handles below are illustrative. Supply the actual source room IDs in `roomSettings` and the actual ceiling IDs in `finishes`. The linked room and ceiling sources must agree. Supply the host level and phase separately when joining a linked survey to the host type catalog.

```json
{
  "method": "air_layout",
  "readOperationIds": ["context-read", "ceiling-read", "host-types-read"],
  "shared": {
    "host": {"level": 101, "phase": 11},
    "roomSettings": [
      {"id": 201, "loads": {"basis": "Balance B", "supplyCfm": 620, "returnCfm": 490, "exhaustCfm": 0}},
      {"id": 202, "loads": {"basis": "Balance B", "supplyCfm": 0, "returnCfm": 0, "exhaustCfm": 85}}
    ],
    "finishes": [
      {"id": 301, "kind": "act", "ref": "RCP B", "grid": {
        "originFt": [1, 1], "pitchIn": [24, 24], "angleDeg": 0, "ref": "RCP B tile center"
      }}
    ]
  }
}
```

The first room would start with two 310 CFM supplies and a 490 CFM return. Confirm the path for the 130 CFM difference. The second room needs makeup air for the 85 CFM exhaust. A door width alone cannot establish transfer capacity. Incomplete balances leave unreported streams unknown. Outside air and ventilation totals cannot be substituted for individual terminal flows.

## Interpret the proposal

- With no room balance the starting estimate for ordinary supply is 1 CFM/ft². The preferred supply maximum is 400 CFM per diffuser. Use `policy.estimateCfmFt2` for another area estimate and `policy.supplyLimitCfm` for a tighter supply cap. Equal splits conserve the requested flow. A return or exhaust quantity with no CFM remains unbalanced.
- A documented single service takes precedence in ordinary rooms. Confirm transfer and room pressure. The compact clean-support assumption is adjustable with `policy.compactCleanFt2` and can be disabled with zero. Size alone cannot establish a pressure relationship. Review controlled suites and specialist air patterns separately.
- The study distinguishes nominal face, neck, occupied module and type ID. A shared catalog is an explicit shortlist. An unbound schedule row must use `typeId: null`. Check reported duplicates, conflicts and provisional mounts. Reconcile any existing terminals before new work.
- Use project or manufacturer performance for the exact assembly. A measured NC point, an upper sample, a bracket across a target and an unknown result are different. Pressure basis must match. Optional `policy.grilleScreen` reserves gross rectangular neck area at a stated velocity and reference. It gives no rated capacity. Verify the actual face, frame, core, free area, pressure, acoustics and throw.
- Coordinates are host feet. Grids start at a measured tile center, with pitch in inches and counterclockwise angle in degrees. Unregistered centers need grid alignment. A null Z is a plan sketch. A missing point requires coordination. For exposed structure, give `openRef` and measured sidewall or duct supports with their inward direction and clear opening.
- In a shared air volume review the adjoining work point and receiving room together. A shared area contributes to only one estimate. Review the load, throw, draft risk and obstructions separately.
- Report the requested scope, how many rooms have all intended duties, which elevations and assemblies are verified, and the specific decisions remaining. Keep specialty holds in the denominator. No study result establishes clinical suitability, installation clearance, ventilation or code compliance.

## Match the round neck to the final branch

Start with one outlet's positive CFM after distributing the room load. The default for ordinary louvered ceiling supplies is one size from the last round branch through the diffuser neck. Use the measured diameter, service, style and connection. Type names and face dimensions vary across catalogs.

| Delivered CFM per outlet | Round runout and neck | Approximate straight friction at upper end, in. w.g./100 ft |
| --- | --- | --- |
| Up to 100 | 6 in | 0.083 |
| Over 100 through 200 | 8 in | 0.072 |
| Over 200 through 400 | 10 in | 0.086 |
| Over 400 through 600 | 12 in | 0.074 |

Zero creates no duty. The table ends at 600. A requested 600 CFM single outlet calls for a comparison, while an ordinary new room layout starts with two supplies at 300 CFM and two 10-inch connections. Check project details, explicit sizes and special patterns separately. The table is an office preference. Keep a conflicting scheduled range or acoustic result visible. An extra outlet proposed to address noise outside the available curve is a comparison to verify. Check the throw, sound and pressure at both duties before resolving it.

Use `operator_design_study` with `method` set to `air_runout` for individual comparisons.

```json
{"method":"air_runout","items":[
  {"id":"A","role":"supply","cfm":150},
  {"id":"B","role":"supply","cfm":300,
   "branch":{"diameterIn":8,"ref":"Dimensioned plan"},
   "neck":{"diameterIn":6,"ref":"Measured terminal port"}}
]}
```

A has an 8-inch target. B retains the shown 8-inch branch and 6-inch neck, flags the mismatch and gives 10 inches as the office default. Do not silently add a transition. The friction estimate uses the rigid round, standard-air assumption in [ASHRAE Fundamentals, chapter 21](https://handbook.ashrae.org/Handbooks/F25/IP/F25_Ch21/F25_Ch21_ip.aspx), IP equations 18, 19 and 21, with density 0.075 lbm/ft³ and roughness 0.0003 ft. It excludes fittings, flex, devices and system effects. Device pressure loss and friction per unit length have different units.

For installed work, use `operator_survey_design` with `air_runouts` and a confirmed source, level, phase and optional host elevation band. Pass one current read operation ID to `air_runout` without overrides. Advance by the reported next offset. The comparison uses the native terminal balance, a physical round device connector and an adjacent straight or flexible duct, directly or through one transition. Confirm ordinary service. Investigate missing and ambiguous measurements with `air_branch`. A schedule-only proposal still needs a loaded family and type. Review return and exhaust register openings independently.

## Distribute and check the last connection

Start at up to 400 CFM per supply and 600 per return or exhaust. Compare a larger inlet above 400. Use a documented `policy.grillePlan` with a reference to change the return or exhaust limit, up to 800. Preserve the actual visible face, trim and mounting space. An allowance based on estimated supply never supplies a missing return balance.

Where the service and project allow it, plan a few feet of straight supported flex, with 6 ft as the office upper preference on each duty. Follow any stricter limits. Keep the manual balancing device on accessible rigid duct near the far end of its dedicated run. Preserve a verified single-outlet terminal-unit exception. Check manufacturer approach requirements, entry turbulence, compression, bends and field noise independently of catalog NC.

Use `air_floor` with `report` set to `connections` for coverage and `air_balance` with an `air_branch` read for individual evidence. A local observation can survive an upstream break. Inspect the route before proposing changes. Gross first straight length ends at the first fitting or control after a direct connection or one transition. Never combine pieces across an elbow for installation space. A connector chord can disprove a maximum, but only measured developed length can support a pass. Check the extra distance to a tapped main's first branch axis separately from the distance to the duct end.
