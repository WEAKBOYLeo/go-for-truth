#!/usr/bin/env node
import { verify } from './core/orchestrator.js';

function parseArgs(argv) {
  const args = { mock: false, piModels: false, modelRouting: false };
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (item === '--text') args.text = argv[++index];
    else if (item === '--url') args.url = argv[++index];
    else if (item === '--mock') args.mock = true;
    else if (item === '--pi-models') args.piModels = true;
    else if (item === '--model-routing') args.modelRouting = true;
    else if (item === '--model-routing-path') args.modelRoutingPath = argv[++index];
    else if (item === '--budget') args.budgetMode = argv[++index];
    else if (item === '--stage-log') args.stageLogLevel = argv[++index];
    else if (item === '--help' || item === '-h') args.help = true;
  }
  return args;
}

function printHelp() {
  console.log(`Gonka Truth Agent V4\n\nUsage:\n  npm run verify -- --text "待核验内容" [--mock|--pi-models|--model-routing] [--budget fast|medium|forever] [--stage-log silent|summary|verbose]\n  npm run verify -- --url "https://example.com/news" [--mock|--pi-models|--model-routing] [--budget fast|medium|forever] [--stage-log silent|summary|verbose]\n`);
}

const args = parseArgs(process.argv.slice(2));

if (args.help || (!args.text && !args.url)) {
  printHelp();
  process.exit(args.help ? 0 : 1);
}

try {
  const { report, paths } = await verify(args, {
    cwd: process.cwd(),
    piModels: args.piModels,
    modelRouting: args.modelRouting,
    modelRoutingPath: args.modelRoutingPath,
    budgetMode: args.budgetMode,
    stageLogLevel: args.stageLogLevel,
  });
  console.log(`Report ID: ${report.id}`);
  console.log(`Truth Score: ${report.truthScore}`);
  console.log(`Verdict: ${report.overallVerdict}`);
  console.log(`JSON: ${paths.json}`);
  console.log(`Markdown: ${paths.markdown}`);
  console.log(`HTML: ${paths.html}`);
  if (report.warnings.length > 0) {
    console.log(`Warnings: ${report.warnings.length}`);
  }
} catch (error) {
  console.error(`Verification failed: ${error.message}`);
  process.exit(1);
}
