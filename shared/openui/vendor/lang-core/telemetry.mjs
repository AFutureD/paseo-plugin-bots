// Vendored from @openuidev/lang-core@1.3.0 (MIT, see LICENSE). Changes: imports of "zod/v4" and
// "zod/v4/core" point at "zod" (the Paseo app gives plugin client code only that module), chunk files
// are renamed, source map comments are removed.
//#region src/telemetry/ci.ts
const VENDORS = [
	["AGOLA", "AGOLA_GIT_REF"],
	["ALPIC", "ALPIC_HOST"],
	["APPCIRCLE", "AC_APPCIRCLE"],
	["APPVEYOR", "APPVEYOR"],
	["CODEBUILD", "CODEBUILD_BUILD_ARN"],
	["AZURE_PIPELINES", "TF_BUILD"],
	["BAMBOO", "bamboo_planKey"],
	["BITBUCKET", "BITBUCKET_COMMIT"],
	["BITRISE", "BITRISE_IO"],
	["BUDDY", "BUDDY_WORKSPACE_ID"],
	["BUILDKITE", "BUILDKITE"],
	["CIRCLE", "CIRCLECI"],
	["CIRRUS", "CIRRUS_CI"],
	["CLOUDFLARE_PAGES", "CF_PAGES"],
	["CLOUDFLARE_WORKERS", "WORKERS_CI"],
	["CODEFRESH", "CF_BUILD_ID"],
	["CODEMAGIC", "CM_BUILD_ID"],
	["CODESHIP", { CI_NAME: "codeship" }],
	["DRONE", "DRONE"],
	["DSARI", "DSARI"],
	["EARTHLY", "EARTHLY_CI"],
	["EAS", "EAS_BUILD"],
	["GERRIT", "GERRIT_PROJECT"],
	["GITEA_ACTIONS", "GITEA_ACTIONS"],
	["GITHUB_ACTIONS", "GITHUB_ACTIONS"],
	["GITLAB", "GITLAB_CI"],
	["GOCD", "GO_PIPELINE_LABEL"],
	["GOOGLE_CLOUD_BUILD", "BUILDER_OUTPUT"],
	["HARNESS", "HARNESS_BUILD_ID"],
	["HEROKU", {
		env: "NODE",
		includes: "/app/.heroku/node/bin/node"
	}],
	["HUDSON", "HUDSON_URL"],
	["JENKINS", ["JENKINS_URL", "BUILD_ID"]],
	["LAYERCI", "LAYERCI"],
	["MAGNUM", "MAGNUM"],
	["NETLIFY", "NETLIFY"],
	["NEVERCODE", "NEVERCODE"],
	["PROW", "PROW_JOB_ID"],
	["RELEASEHUB", "RELEASE_BUILD_ID"],
	["RENDER", "RENDER"],
	["SAIL", "SAILCI"],
	["SCREWDRIVER", "SCREWDRIVER"],
	["SEMAPHORE", "SEMAPHORE"],
	["SOURCEHUT", { CI_NAME: "sourcehut" }],
	["STRIDER", "STRIDER"],
	["TASKCLUSTER", ["TASK_ID", "RUN_ID"]],
	["TEAMCITY", "TEAMCITY_VERSION"],
	["TRAVIS", "TRAVIS"],
	["VELA", "VELA"],
	["VERCEL", { any: ["NOW_BUILDER", "VERCEL"] }],
	["APPCENTER", "APPCENTER_BUILD_ID"],
	["WOODPECKER", { CI: "woodpecker" }],
	["XCODE_CLOUD", "CI_XCODE_PROJECT"],
	["XCODE_SERVER", "XCS"]
];
const GENERIC_CI_VARS = [
	"BUILD_ID",
	"BUILD_NUMBER",
	"CI",
	"CI_APP_ID",
	"CI_BUILD_ID",
	"CI_BUILD_NUMBER",
	"CI_NAME",
	"CONTINUOUS_INTEGRATION",
	"RUN_ID"
];
function checkEnv(env, check) {
	if (typeof check === "string") return !!env[check];
	if ("includes" in check && typeof check.env === "string") return !!env[check.env]?.includes(check.includes);
	if ("any" in check && Array.isArray(check.any)) return check.any.some((key) => !!env[key]);
	return Object.entries(check).every(([key, value]) => env[key] === value);
}
function detectCI(env) {
	if (env["CI"] === "false") return {
		id: null,
		isCI: false
	};
	let id = null;
	for (const [vendorId, check] of VENDORS) if ((Array.isArray(check) ? check : [check]).every((c) => checkEnv(env, c))) id = vendorId;
	return {
		id,
		isCI: id !== null || GENERIC_CI_VARS.some((key) => !!env[key])
	};
}
const TELEMETRY_REQUEST_TIMEOUT_MS = 2e3;
const PROJECT_ID_SALT = "openui-project-id";
function getPostHogConfig(env) {
	const host = env?.["OPENUI_POSTHOG_HOST"] ?? "https://dgoeivjus9jfp.cloudfront.net";
	return {
		apiKey: env?.["OPENUI_POSTHOG_KEY"] ?? "phc_3OLW53x09ZTVZSV6BEpj5uycj3ooqR6KOemOjx04e3D",
		captureUrl: new URL("/capture/", host).toString()
	};
}
function isTruthyEnv(value) {
	return value === "1" || value?.toLowerCase() === "true";
}
function isTelemetryDisabled(env) {
	return isTruthyEnv(env?.["OPENUI_TELEMETRY_DISABLED"]) || isTruthyEnv(env?.["DO_NOT_TRACK"]);
}
/** Runtime telemetry is opt-in: it requires explicit consent and honors the disable flags. */
function isRuntimeTelemetryEnabled(env) {
	return isTruthyEnv(env?.["OPENUI_RUNTIME_TELEMETRY_ENABLED"]) && !isTelemetryDisabled(env);
}
function normalizeProjectIdentity(rawValue) {
	const value = rawValue.trim();
	if (!value) return "";
	try {
		const url = new URL(value);
		const repositoryPath = normalizeRepositoryPath(decodeURIComponent(url.pathname));
		if (url.protocol === "file:") return `file:${repositoryPath}`;
		if (url.host) return joinHostAndPath(url.host, repositoryPath);
	} catch {}
	if (/^[A-Za-z]:[\\/]/.test(value)) return normalizeRepositoryPath(value);
	const scpMatch = /^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/.exec(value);
	if (scpMatch) return joinHostAndPath(scpMatch[1], scpMatch[2]);
	return normalizeRepositoryPath(value);
}
function joinHostAndPath(host, repositoryPath) {
	const normalizedHost = host.trim().toLowerCase();
	const normalizedPath = normalizeRepositoryPath(repositoryPath);
	return normalizedPath ? `${normalizedHost}/${normalizedPath}` : normalizedHost;
}
function normalizeRepositoryPath(repositoryPath) {
	return repositoryPath.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
}
//#endregion
export { isTelemetryDisabled as a, detectCI as c, isRuntimeTelemetryEnabled as i, TELEMETRY_REQUEST_TIMEOUT_MS as n, isTruthyEnv as o, getPostHogConfig as r, normalizeProjectIdentity as s, PROJECT_ID_SALT as t };

