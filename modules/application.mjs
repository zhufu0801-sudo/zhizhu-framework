import { chatWithTools } from './models/provider.mjs';
import {createSso} from './identity/sso.mjs';
import {installDataSchema,createDataService} from './data/service.mjs';
import {createQualityOperations} from './evaluation/operations.mjs';
import {createSetupRoutes} from './onboarding/setup.mjs';
import {createSourceSync} from './knowledge/sync.mjs';
import { createDocFolders } from './knowledge/folders.mjs';
import {installStandards,createStandardRoutes} from './knowledge/standard.mjs';
import {createEmployees} from './identity/employees.mjs';
import {installLifecycle,createLifecycle} from './identity/lifecycle.mjs';
import {installDepartmentSchema,createDepartmentRoutes} from './security/departments.mjs';
import { createOnboardingRoutes } from './onboarding/routes.mjs';
import { createQuality } from './evaluation/quality.mjs';
import { createScheduledBackup } from './storage/scheduled-backup.mjs';
import { createBudget } from './governance/budget.mjs';
import { createAccount } from './identity/account.mjs';
import { createGovernance } from './governance/service.mjs';
import { createPortalRoutes } from './portal/routes.mjs';
import { createPlugins } from './plugins/service.mjs';
import { createAgent } from './agent/service.mjs';
import { createApprovals } from './approvals/service.mjs';
import { createCaptures } from './captures/service.mjs';
import { createUpkeep } from './knowledge/upkeep.mjs';
import { createObjects } from './objects/service.mjs';
import { createCanary } from './assistants/canary.mjs';
import { createTraces } from './traces/service.mjs';
import { createTablesAi } from './tables-ai/service.mjs';
import { createMcpServer } from './mcp-server/service.mjs';
import { createFollowups } from './followups/service.mjs';
import { createRenewals } from './renewals/service.mjs';
import { createShield } from './shield/service.mjs';
import { createWorkbench } from './workbench/service.mjs';
import { createWikiWeekly } from './wiki/weekly.mjs';
import { createHarvest } from './knowledge/harvest.mjs';
import { createBilingual } from './knowledge/bilingual.mjs';
import { createAudio } from './knowledge/audio.mjs';
import { createOidc } from './identity/oidc.mjs';
import { createLedger } from './governance/ledger.mjs';
import { createMaintenance } from './operations/maintenance.mjs';
import { createTasks } from './tasks/service.mjs';
import { createChannels } from './channels/service.mjs';
import { createNotifications } from './notifications/service.mjs';
import { createFlows } from './flows/service.mjs';
import { createSync } from './sync/service.mjs';
import { createIndustry } from './industry/service.mjs';
import { createMetrics } from './metrics/service.mjs';
import { createStart } from './start/service.mjs';
import { installSkillSchema, createSkills } from './skills/service.mjs';
import { installWikiSchema, installWikiIndexTriggers } from './wiki/schema.mjs';
import { createWiki } from './wiki/service.mjs';
import { createImportService, createImportRoutes } from './knowledge/imports.mjs';
import { createPreparationRoutes } from './knowledge/preparation.mjs';
import { installStructureSchema, createStructureRoutes } from './knowledge/structure.mjs';
import { installRouteStats } from './knowledge/route-stats.mjs';
import { createKnowledgeRetriever } from './knowledge/strategies.mjs';
import { installExchangeSchema, createExchangeRoutes } from './knowledge/exchange.mjs';
import { createRagService } from './rag/service.mjs';
import { createRagRoutes } from './rag/routes.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDB, queries, SCHEMA_VERSION } from './storage/sqlite.mjs';
import { cryptoStore } from './security/credentials.mjs';
import { id, now, fail } from './core/values.mjs';
import { installAcceptanceSchema } from './evaluation/catalog.mjs';
import { computeEngineFingerprint } from './core/engine.mjs';
import { keywordRetriever } from './knowledge/keyword-retriever.mjs';
import { createGuest } from './identity/guest.mjs';
import { createIdentityService } from './identity/service.mjs';
import { createPermissions } from './security/permissions.mjs';
import { createKnowledgeService } from './knowledge/service.mjs';
import { createConversationService } from './conversations/service.mjs';
import { createEvaluationService } from './evaluation/service.mjs';
import { createEvaluationJobs } from './evaluation/jobs.mjs';
import { createIdentityRoutes } from './identity/routes.mjs';
import { createMemberRoutes } from './identity/workspace-routes.mjs';
import { createModelRoutes } from './models/routes.mjs';
import { createTemplateRoutes } from './templates/routes.mjs';
import { createOperationRoutes } from './operations/routes.mjs';
import { createBackupRoutes } from './storage/routes.mjs';
import { createAssistantRoutes } from './assistants/routes.mjs';
import { createKnowledgeRoutes } from './knowledge/routes.mjs';
import { createConversationRoutes } from './conversations/routes.mjs';
import { createEvaluationRoutes } from './evaluation/routes.mjs';
import { createRouter } from './core/router.mjs';
import { createHttpServer } from './core/http.mjs';
import { createClientAddress } from './security/client-address.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function createApp({
  dataDir = path.join(root, 'data'),
  retriever,
  parseImport,
  publicOrigin,
  // An HTTPS address on which only the chat apps' callbacks (/hooks/…) are reachable, e.g. a tunnel.
  hookOrigin,
  // Other sites this company's pages may show inside a frame (HTTPS origins the operator lists, e.g. the
  // company's own Teable). None by default: pages then frame nothing but 知筑 itself.
  frameOrigins = [],
  // Demo only: accept the Bot Framework Emulator on this computer (the port 知筑 listens on).
  teamsEmulatorPort,
  trustedProxies = [],
  generateWiki,
  backupOptions,
  sendMail,
  accountOrigin,
  deliverAlert,
  pluginDirs = [],
  // The folder of hot-plug packs ('' = none), and the companies whose administrators may plug them in and out
  // (none named = the first company).
  packsDir = '',
  packAdminTenants = [],
  // Whether a pack may be uploaded from the plugins page (otherwise only placed in the folder on the server).
  packUpload = true,
  // Minutes a session may stay unused before it ends (30 when not given; identity/service.mjs keeps it in bounds).
  sessionIdleMinutes,
  // 资料文件夹同步 (docs/DOC-FOLDERS.md): the directory that holds every company's own folders ('' = switched off),
  // other folders the operator lets companies read, and the companies that may use those (none named = the first).
  docFolderDir = '',
  docFolderRoots = [],
  docFolderTenants = [],
  docFolderIntervalMs,
  taskIntervalMs,
  followupIntervalMs,
  // Test only: how the provider's balance and the site certificate are read, and how often notices are looked at.
  renewalOptions,
  oidcClients,
  // Test only: other addresses for the chat apps' services, and permission to use local ones.
  channelEndpoints,
  // Test only: how often the dashboard checks whether a daily brief is due.
  dashboardIntervalMs,
  notifyLoopback = false,
  flowIntervalMs,
  syncIntervalMs,
  // Shorter intervals for plugins' background checks, for tests: tableSyncIntervalMs, tableReminderMs.
  timing = {},
} = {}) {
  const clientAddress = createClientAddress(trustedProxies);
  const db = openDB(dataDir),
    vault = cryptoStore(dataDir),
    limits = new Map(),
    busy = new Set();
  installDepartmentSchema(db);
  installLifecycle(db);
  installDataSchema(db);
  installStandards(db);
  installAcceptanceSchema(db);
  installWikiSchema(db);
  installStructureSchema(db);
  installRouteStats(db);
  installExchangeSchema(db);
  installSkillSchema(db);
  db.exec('CREATE TABLE IF NOT EXISTS doc_classifications(tenant TEXT,doc TEXT,level TEXT NOT NULL,PRIMARY KEY(tenant,doc))');
  const {get,all,run} = queries(db);
  // Every audit record is linked to the previous one of the same company.
  const ledger = createLedger({ db, get, all, run, owner: (m) => context.owner(m) }),
    audit = ledger.record;
  function rate(key, max, period = 60000) {
    const t = Date.now(),
      x = limits.get(key);
    if (!x || x.end < t) {
      limits.set(key, { n: 1, end: t + period });
      if (limits.size > 10000) for (const [k, v] of limits) if (v.end < t) limits.delete(k);
    } else if (++x.n > max) fail(429, '操作过于频繁，请稍后重试');
  }
  const context = {
    dataDir,
    ledger,
    publicOrigin,
    sessionIdleMinutes,
    // Where chat apps call 知筑: the hook-only address, or the company address when there is one.
    hookOrigin: hookOrigin || publicOrigin,
    teamsEmulatorPort,
    clientAddress,
    deliverAlert,
    channelEndpoints: channelEndpoints || {},
    dashboardIntervalMs,
    db,
    vault,
    get,
    all,
    run,
    audit,
    rate,
    busy,
    retriever,
    engineFingerprint: computeEngineFingerprint(root),
    ...Object.fromEntries(Object.entries(timing).filter(([key, value]) => /Ms$/.test(key) && Number.isFinite(value))),
  };
  const backups=createScheduledBackup({dataDir,...backupOptions,onFailure:()=>{for(const tenant of all('SELECT id FROM tenants'))context.budget?.alert(tenant.id,'backup_failed');},onOffsiteFailure:(error)=>console.error(JSON.stringify({event:'offsite_backup_failed',error}))});
  context.backups=backups;
  context.mailConfigured=!!sendMail;
  context.guest = createGuest(context);
  Object.assign(
    context,
    createIdentityService(context),
    createPermissions(context),
    createKnowledgeService(context),
  );
  context.sso=createSso(context);
  context.account=createAccount({...context,sessionIdleMinutes,sendMail,accountOrigin:accountOrigin||publicOrigin});
  context.employees=createEmployees({...context,sendMail,accountOrigin:accountOrigin||publicOrigin});
  const rag = createRagService({...context,onFailure:t=>context.budget?.alert(t,'index_failed'),queryLimit:t=>context.governance.settings(t).embeddingRequestsPerMinute});
  installWikiIndexTriggers(db);
  context.rag = rag;
  context.data=createDataService(context);
  // In "auto" mode a question the rules cannot place is classified by the company's model (question only).
  context.retriever = createKnowledgeRetriever({rag: retriever || rag, get, data:context.data, model:{
    config:(t)=>{try{return JSON.parse(get('SELECT model FROM tenants WHERE id=?',t)?.model||'{}');}catch{return {};}},
    key:(conf)=>conf.secret?vault.open(conf.secret):'',
    rate:(t)=>rate('model:'+t,context.governance?.settings?.(t)?.modelRequestsPerMinute||30),
    call:chatWithTools,
  }});
  context.budget = createBudget({ ...context, onAlert: (t, kind) => context.channels?.systemAlert(t, kind) });
  const pluginMetadata = (t) => context.plugins?.traceMetadata(t) ?? {};
  context.governance = createGovernance({ ...context, pluginMetadata });
  // Chat apps register themselves while plugins load; what they call (answers, tools) is looked up when a message arrives.
  context.channels = createChannels(context);
  // The bell, email and push ride along with what already tells chat apps.
  context.notifications = createNotifications(context, { allowLoopback: notifyLoopback });
  context.notifications.attach(context.channels);
  // Flows hear of records and events from plugins, so they exist before plugins load.
  context.flows = createFlows(context, { intervalMs: flowIntervalMs });
  // Data sync hears of changed records through flows, and plugins offer it their tables: it exists before both are used.
  context.sync = createSync(context, { intervalMs: syncIntervalMs });
  // Plugins load here: after the services they may use, before anything captures the engine fingerprint.
  const plugins = createPlugins(context, { root, pluginDirs, packsDir, packAdminTenants, packUpload });
  context.plugins = plugins;
  context.pluginMetadata = pluginMetadata;
  context.engineFingerprint = plugins.fingerprint(context.engineFingerprint);
  const wiki = createWiki({ ...context, generateWiki });
  Object.assign(context, createConversationService(context));
  const answer = context.answer;
  context.answer = (t, u, m, a, b, options) =>
    context.governance.track(t, u, a.id, options?.evaluation ? 'evaluation' : 'chat', async () => {
      // E6: a person in a trial gets the trial version (drafts and tests are unaffected).
      const result = await answer(t, u, m, b?.draft === true || options?.snapshot ? a : context.canary.view(t, a, u), b, options);
      // D2: documents that disagree are settled in the documents: their owners hear of it.
      if (!options?.evaluation) { try { context.upkeep?.conflictNotice(t, a.name, b.question, result.answer, result.sources); } catch {} }
      return result;
    });
  context.canary = createCanary(context);
  context.approvals = createApprovals(context);
  context.captures = createCaptures(context);
  context.upkeep = createUpkeep(context);
  context.objects = createObjects(context);
  context.traces = createTraces(context);
  context.tablesAi = createTablesAi(context);
  context.mcpServer = createMcpServer(context);
  context.followups = createFollowups(context, { intervalMs: followupIntervalMs || 60000 });
  // 到期与更新: quota, expiry dates and content that goes stale, with notices ahead of time (docs/RENEWALS.md).
  context.renewals = createRenewals(context, renewalOptions || {});
  // AI 隐私盾: the company's dictionary and settings for the local privacy gateway (docs/SHIELD.md).
  context.shield = createShield(context);
  context.workbench = createWorkbench(context);
  context.wikiWeekly = createWikiWeekly(context);
  context.skills = createSkills(context);
  context.agent = createAgent(context);
  {
    // E6: the same for answers that look data up.
    const ask = context.agent.ask;
    context.agent.ask = (t, user, m, a, body = {}, options = {}) => ask(t, user, m, body.draft === true || options.snapshot ? a : context.canary.view(t, a, user.id), body, options);
  }
  context.tasks = createTasks(context, { intervalMs: taskIntervalMs });
  context.quality = createQuality({...context,state:(...args)=>context.regressionState(...args)});
  Object.assign(context, createEvaluationService(context));
  context.jobs = createEvaluationJobs(context);
  context.qualityOperations=createQualityOperations(context);
  context.sourceSync=createSourceSync(context);
  const knowledge = createKnowledgeRoutes(context);
  // D4: a document made as a person through the same route as the documents page.
  context.knowledgeCreate = (t, u, m, aid, body) => knowledge({ p: ['api', 'workspaces', t, 'assistants', aid, 'docs'], method: 'POST', body, u, t, m, aid, sub: 'docs' });
  const harvest = createHarvest(context);
  context.bilingual = createBilingual(context);
  context.docFolders = createDocFolders(context, { baseDir: docFolderDir, roots: docFolderRoots, tenants: docFolderTenants, intervalMs: docFolderIntervalMs || 20000, parse: parseImport });
  const audio = createAudio(context);
  const
    conversation = createConversationRoutes(context),
    evaluation = createEvaluationRoutes(context);
  const imports = createImportService({ ...context, parseImport });
  const onboarding = createOnboardingRoutes(context);
  const ragRoutes = createRagRoutes({ ...context, rag });
  const children = new Map([
    ['standard-answers',createStandardRoutes(context)],
    ['harvest', harvest.routes],
    ['recordings', audio.recordingRoutes],
    ['sync',context.sourceSync.routes],
    ['folders', context.docFolders.routes],
    ['quality-tools',context.qualityOperations.routes],
    ['structure', createStructureRoutes(context)],
    ['exchange', createExchangeRoutes(context)],
    ['quality', context.quality.routes],
    ['wiki', wiki.routes],
    ['index', ragRoutes],
    ['imports', createImportRoutes({ ...context, imports, wiki })],
    ['preparation', createPreparationRoutes({ ...context, wiki })],
    ['readiness', onboarding],
    ['docs', knowledge],
    ['upload', knowledge],
    ['chat', conversation],
    ['agent', context.agent.routes],
    ['skills', context.skills.routes],
    ['chats', conversation],
    ['feedback', conversation],
    ...['acceptance', 'publish', 'releases', 'tests', 'evaluate', 'evaluation-runs', 'evaluation-jobs', 'canary'].map((name) => [name, evaluation]),
  ]);
  const assistants = createAssistantRoutes({ ...context, children }),
    members = createMemberRoutes(context),
    model = createModelRoutes(context),
    templates = createTemplateRoutes(context),
    operations = createOperationRoutes(context),
    backup = createBackupRoutes(context);
  const workspaces = new Map([
    ['setup',createSetupRoutes(context)],
    ['data',context.data.routes],
    ['people',createLifecycle(context)],
    ['guest-access', context.guest.routes],
    ['employees',context.employees.routes],
    ['departments',createDepartmentRoutes(context)],
    ['sso',context.sso.settings],
    ['budget',context.budget.routes],
    ['backup-status',async ({m,method})=>{context.operate(m);if(method==='GET')return backups.status();}],
    ['portal', createPortalRoutes(context)],
    ['approvals', context.approvals.routes],
    ['captures', context.captures.routes],
    ['objects', context.objects.routes],
    ['ai-traces', context.traces.routes],
    ['ai-columns', context.tablesAi.routes],
    ['mcp-server', context.mcpServer.routes],
    ['followups', context.followups.routes],
    ['renewals', context.renewals.routes],
    ['shield', context.shield.routes],
    ['my-day', context.workbench.routes],
    ['wiki-weekly', context.wikiWeekly.routes],
    ['speech', audio.speechRoutes],
    ['ledger', ledger.routes],
    ['maintenance', createMaintenance(context)],
    ['tasks', context.tasks.routes],
    ['channels', context.channels.routes],
    ['notifications', context.notifications.routes],
    ['flows', context.flows.routes],
    ['sync', context.sync.routes],
    ['governance', context.governance.routes],
    ['traces', context.governance.routes],
    ['embedding', ragRoutes],
    ['requirements', onboarding],
    ['assistants', assistants],
    ['members', members],
    ['invites', members],
    ['model', model],
    ['templates', templates],
    ['audit', operations],
    ['stats', operations],
    ['diagnostics', operations],
    ['backup', backup],
    ['restore', backup],
  ]);
  plugins.mount(workspaces);
  workspaces.set('industry', createIndustry(context, { workspaces }).routes);
  workspaces.set('start', createStart(context, { workspaces }).routes);
  context.metrics = createMetrics(context);
  workspaces.set('metrics', context.metrics.routes);
  // What maintenance staff may call. Kept as an explicit list: a new interface is closed to them until it is added here.
  const operatorResources = new Set(['plugins', 'diagnostics', 'backup-status', 'maintenance']);
  const api = createRouter({
    ...context,
    identity: createIdentityRoutes(context),
    workspaces,
    operatorResource: (resource) => operatorResources.has(resource) || plugins.operatorResources().has(resource),
  });
  run('INSERT OR IGNORE INTO schema_migrations(version,applied) VALUES(?,?)',SCHEMA_VERSION,now());
  // Single sign-on for tools next to 知筑 (Teable): 知筑 as an OpenID Connect provider, when clients are set.
  const oidc = createOidc(context, { clients: oidcClients, publicOrigin });
  // A visitor is not signed in for the tools next to 知筑.
  const signedIn = (req) => { const u = context.session(req); return u?.guest ? null : u; };
  const server = createHttpServer({ root, api, publicOrigin, hookOrigin, frameOrigins, pluginAsset: plugins.asset, webhook: plugins.webhook, mcp: context.mcpServer.endpoint,
    oidc: oidc.enabled ? (req, rest) => oidc.handle({ ...rest, user: signedIn(req) }) : null });
  plugins.start();
  let closing;
  return {
    server,
    db,
    close: () => closing ||= (async () => {
      context.qualityOperations.close();
      context.governance.close();
      const settled = await Promise.allSettled([
        server.beginShutdown(), imports.close(), wiki.close(), rag.close(),
        context.jobs.close(),
        context.agent.close(),
        context.tasks.close(),
        context.followups.close(),
        context.renewals.close(),
        context.wikiWeekly.close(),
        context.flows.close(),
        context.sync.close(),
        context.sourceSync.close(),
        context.docFolders.close(),
        context.budget.close(), backups.close(), plugins.close(),
      ]);
      db.close();
      const failed = settled.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
    })(),
  };
}
