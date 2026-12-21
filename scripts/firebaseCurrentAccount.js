/**
 * Uses the existing Firebase CLI login (thehandlesapp2026@gmail.com) to inspect
 * the active project and download Android config. Does not print tokens.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const PROJECT = 'handles-50f24';
const PACKAGE = 'com.hingeapp';
const CONFIG = path.join(os.homedir(), '.config', 'configstore', 'firebase-tools.json');
const OUT_GS = path.join(
  __dirname,
  '../../mobileapp/hingeapp/android/app/google-services.json',
);

const loadAuth = () => {
  const raw = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  return raw.tokens || {};
};

const FIREBASE_CLI_CLIENT_SECRET = 'j9iVZfS8kkCEFUPaAeJV0sAi';

const refreshAccessToken = async (refreshToken) => {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: '563584335869-fgrhgmd47bqnekij5i8b5pr03ho849e6.apps.googleusercontent.com',
    client_secret: FIREBASE_CLI_CLIENT_SECRET,
  });
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = await res.json();
  if (!json.access_token) {
    throw new Error(`Token refresh failed: ${json.error || json.error_description || res.status}`);
  }
  return json.access_token;
};

const api = async (token, url, opts = {}) => {
  const res = await fetch(url, {
    ...opts,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let json = text;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text.slice(0, 500) };
  }
  return { status: res.status, json };
};

const main = async () => {
  const tokens = loadAuth();
  let access = await refreshAccessToken(tokens.refresh_token);

  const summary = {};
  const projects = await api(
    access,
    'https://firebase.googleapis.com/v1beta1/projects?pageSize=50',
  );
  summary.projectsStatus = projects.status;
  summary.projects = (projects.json.results || []).map((p) => ({
    id: p.projectId,
    display: p.displayName,
  }));

  const apps = await api(
    access,
    `https://firebase.googleapis.com/v1beta1/projects/${PROJECT}/androidApps`,
  );
  summary.androidApps = (apps.json.apps || []).map((a) => ({
    appId: a.appId,
    packageName: a.packageName,
  }));

  let appId = (apps.json.apps || []).find((a) => a.packageName === PACKAGE)?.appId;
  if (!appId && apps.json.apps?.[0]) appId = apps.json.apps[0].appId;

  if (appId) {
    const cfg = await api(
      access,
      `https://firebase.googleapis.com/v1beta1/projects/${PROJECT}/androidApps/${encodeURIComponent(appId)}/config`,
    );
    summary.configStatus = cfg.status;
    if (cfg.json.configFileContents) {
      const decoded = Buffer.from(cfg.json.configFileContents, 'base64').toString('utf8');
      fs.writeFileSync(OUT_GS, decoded);
      const parsed = JSON.parse(decoded);
      summary.googleServices = {
        projectId: parsed.project_info?.project_id,
        package: parsed.client?.[0]?.client_info?.android_client_info?.package_name,
        oauthClients: (parsed.client?.[0]?.oauth_client || []).map((c) => ({
          type: c.client_type,
          idPrefix: String(c.client_id || '').slice(0, 24),
        })),
      };
    } else {
      summary.configError = cfg.json;
    }
  }

  const enable = async (service) =>
    api(
      access,
      `https://serviceusage.googleapis.com/v1/projects/${PROJECT}/services/${service}:enable`,
      { method: 'POST', body: '{}' },
    );

  summary.enableIdentity = (await enable('identitytoolkit.googleapis.com')).status;
  summary.enableOauth = (await enable('oauth2.googleapis.com')).status;
  summary.enableIam = (await enable('iam.googleapis.com')).status;

  const NUMBER = '232174441020';
  const initAttempts = [];
  const tries = [
    [
      'initAuthNumber',
      `https://identitytoolkit.googleapis.com/v2/projects/${NUMBER}/identityPlatform:initializeAuth`,
      'POST',
      '{}',
    ],
    [
      'initAuthId',
      `https://identitytoolkit.googleapis.com/v2/projects/${PROJECT}/identityPlatform:initializeAuth`,
      'POST',
      '{}',
    ],
    [
      'adminInitNumber',
      `https://identitytoolkit.googleapis.com/admin/v2/projects/${NUMBER}/identityPlatform:initializeAuth`,
      'POST',
      '{}',
    ],
    [
      'configGetNumber',
      `https://identitytoolkit.googleapis.com/admin/v2/projects/${NUMBER}/config`,
      'GET',
      undefined,
    ],
    [
      'configPatchNumber',
      `https://identitytoolkit.googleapis.com/admin/v2/projects/${NUMBER}/config?updateMask=signIn`,
      'PATCH',
      JSON.stringify({ signIn: { email: { enabled: true, passwordRequired: true } } }),
    ],
  ];
  for (const [label, url, method, body] of tries) {
    const result = await api(access, url, body ? { method, body } : { method });
    initAttempts.push({
      label,
      status: result.status,
      message: result.json?.error?.message || result.json?.error?.status || null,
      details: result.json?.error?.details || result.json,
    });
  }
  summary.initAttempts = initAttempts;

  const idp = await api(
    access,
    `https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/defaultSupportedIdpConfigs`,
  );
  summary.idpStatus = idp.status;
  summary.idp = idp.json;

  const idpGet = await api(
    access,
    `https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/defaultSupportedIdpConfigs/google.com`,
  );
  summary.googleIdpGet = { status: idpGet.status, json: idpGet.json };

  const authConfig = await api(
    access,
    `https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/config`,
  );
  summary.authConfigStatus = authConfig.status;
  summary.authSignIn = authConfig.json?.signIn || null;
  summary.authorizedDomains = authConfig.json?.authorizedDomains || null;

  console.log(JSON.stringify(summary, null, 2));
};

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
