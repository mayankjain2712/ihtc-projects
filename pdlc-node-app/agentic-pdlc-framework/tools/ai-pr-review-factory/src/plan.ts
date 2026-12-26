import { readFile } from "node:fs/promises";
import { buildPackets } from "./context.ts";
import { defaultConfig } from "./factory.ts";
import { validate } from "./validation.ts";

const [file,settings]=process.argv.slice(2);
if (!file) throw Error("Usage: npm run plan -- input.json [factory.config.json]");
const input=JSON.parse(await readFile(file,"utf8"));
const config=settings ? JSON.parse(await readFile(settings,"utf8")) : await defaultConfig();
validate(input,config);
const {bytes,baselineBytes,plannedBytes}=buildPackets(input,config,true);
console.log(JSON.stringify({baselineBytes,plannedBytes,bytes},null,2));
