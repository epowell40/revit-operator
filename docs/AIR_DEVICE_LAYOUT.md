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

- With no room balance the starting estimate for ordinary supply is 1 CFM/ft². The preferred supply maximum is 400 CFM per diffuser. Use `policy.estimateCfmFt2` and `policy.supplyLimitCfm` for explicit alternatives. Equal splits conserve the requested flow. A return or exhaust quantity with no CFM remains unbalanced.
- A documented single service takes precedence in ordinary rooms. Confirm transfer and room pressure. The compact clean-support assumption is adjustable with `policy.compactCleanFt2` and can be disabled with zero. Size alone cannot establish a pressure relationship. Review controlled suites and specialist air patterns separately.
- The study distinguishes nominal face, neck, occupied module and type ID. A shared catalog is an explicit shortlist. An unbound schedule row must use `typeId: null`. Check reported duplicates, conflicts and provisional mounts. Reconcile any existing terminals before new work.
- Use project or manufacturer performance for the exact assembly. A measured NC point, an upper sample, a bracket across a target and an unknown result are different. Pressure basis must match. Optional `policy.grilleScreen` reserves gross rectangular neck area at a stated velocity and reference. It gives no rated capacity. Verify the actual face, frame, core, free area, pressure, acoustics and throw.
- Coordinates are host feet. Grids start at a measured tile center, with pitch in inches and counterclockwise angle in degrees. Unregistered centers need grid alignment. A null Z is a plan sketch. A missing point requires coordination. For exposed structure, give `openRef` and measured sidewall or duct supports with their inward direction and clear opening.
- In a shared air volume review the adjoining work point and receiving room together. A shared area contributes to only one estimate. Review the load, throw, draft risk and obstructions separately.
- Report the requested scope, how many rooms have all intended duties, which elevations and assemblies are verified, and the specific decisions remaining. Keep specialty holds in the denominator. No study result establishes clinical suitability, installation clearance, ventilation or code compliance.
