// From the repo root, build apps/operator-backend first. With installed Revit metadata use
// node scripts/native-survey-check/emit.mjs 2024 | dotnet run -c Release --project scripts/native-survey-check
// Read-only compile check. Does not open a document, install anything or qualify execution.
import { expandPowerSurvey } from "../../apps/operator-backend/dist/src/equipment/power_survey.js";
import { expandDesignSurvey } from "../../apps/operator-backend/dist/src/design/survey.js";

const years = [...new Set(process.argv.slice(2))];
if (!years.length || years.some(y => !["2023", "2024"].includes(y)))
  throw new Error("Specify installed Revit 2023 and/or 2024 target years.");
const cases = [];
for (const target_revit_year of years) {
  const room = { source:42, level:13, phase:17 };
  const check = (name, generate, args) => {
    const read = generate({target_revit_year,...args});
    cases.push({ Name:name, Source:read.source, Entry:read.native_program.entry_type,
      Year:Number(target_revit_year), Mode:read.mode });
  };
  check("sources",expandDesignSurvey,{ step:"sources" });
  check("rooms",expandDesignSurvey,{ step:"rooms", ...room });
  for (const focus of ["all","data","call"])
    check(focus,expandDesignSurvey,{ step:"room_context", ...room, room_ids:[18,23], focus });
  check("ceiling",expandDesignSurvey,{step:"ceiling_context",...room,room_ids:[21],height_in:150});
  check("sightlines",expandDesignSurvey,{step:"sightlines",...room,height_in:61,targets_ft:[[57,12,9],[20,31,8.5]],
    walk_ft:[[12,34],[21,34],[22,18]],spacing_in:6});
  check("section",expandDesignSurvey,{ step:"section", ...room, element_ids:[712,713],
    origin_ft:[0.025,-2,0], inward:[0.6,0.8] });
  for(const strip of [true,false])
    check(strip?"plate-strip":"plate",expandDesignSurvey,{step:"mount_face",...room,element_ids:[712,713],
      origin_ft:[0.025,-2,3.5],inward:[0.6,0.8],width_in:4.5,height_in:4,
      ...(strip?{clear_below_in:[35,2,4]}:{})});
  check("mount-options",expandDesignSurvey,{step:"mount_options",...room,element_ids:[712,713],
    origin_ft:[.025,-2,3.5],inward:[.6,.8],width_in:4,height_in:4.5,reach_in:12});
  check("openings",expandDesignSurvey,{ step:"openings", ...room, element_ids:[712], room_ids:[23], anchor_id:19 });
  check("openings-vector",expandDesignSurvey,{ step:"openings", ...room, element_ids:[733], room_ids:[23], inward:[0.8,-0.6] });
  check("zones",expandDesignSurvey,{ step:"zone_rooms", ...room, room_ids:[18,23],
    floor_number:4, page:1, pages:2, series:1 });
  check("numbers",expandDesignSurvey,{step:"rooms",...room,room_numbers:["A-154","B.14"]});
  check("controls",expandDesignSurvey,{step:"zone_controls",...room,room_ids:[18,23],control_height_in:46});
  check("envelope",expandDesignSurvey,{step:"zone_envelope",...room,shell_source:22,shell_phase:80,room_ids:[18,23],
    floor_number:2,series:78,page:2,pages:2,envelope_complete:true});
  check("types",expandPowerSurvey,{ step:"types", source:42 });
  check("instances",expandPowerSurvey,{ step:"instances", source:42, type_ids:[233] });
  check("televisions",expandPowerSurvey,{ step:"televisions",source:42,room_source:42,room_phase:17 });
  check("service",expandPowerSurvey,{ step:"service",element_ids:[13,18] });
  check("panels",expandPowerSurvey,{ step:"panels" });
}
process.stdout.write(JSON.stringify(cases));
