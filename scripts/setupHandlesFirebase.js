/**
 * One-shot setup for Firebase project handles-50f24
 * (thehandlesapp2026@gmail.com). Writes local secrets; prints a safe summary only.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const PROJECT = 'handles-50f24';
const PROJECT_NUMBER = '232174441020';
const PACKAGE = 'com.hingeapp';
const ANDROID_APP_ID = '1:232174441020:android:3b1f12f6b5e9dee212a939';
const SA_ID = 'firebase-adminsdk-handles';
const SA_EMAIL = `${SA_ID}@${PROJECT}.iam.gserviceaccount.com`;
const SUPPORT_EMAIL = 'thehandlesapp2026@gmail.com';

const CONFIG = path.join(os.homedir(), '.config', 'configstore', 'firebase-tools.json');
const OUT_GS = path.join(
  __dirname,
  '../../mobileapp/hingeapp/android/app/google-services.json',
);
const OUT_SA = path.join(__dirname, '../firebase-service-account.json');
const FIREBASE_CLI_CLIENT_SECRET = 'j9iVZfS8kkCEFUPaAeJV0sAi';

const loadAuth = () => {
  const raw = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  if (raw.tokens?.refresh_token) return raw.tokens;
  const extra = (raw.additionalAccounts || []).find(
    (a) => a.user?.email === SUPPORT_EMAIL || a.tokens?.refresh_token,
  );
  return extra?.tokens || raw.tokens || {};
};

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
    json = { raw: text.slice(0, 400) };
  }
  return { status: res.status, json };
};

const prefix = (value) => String(value || '').slice(0, 28);

const errMsg = (json) => json?.error?.message || json?.error?.status || json?.error || null;

const main = async () => {
  const tokens = loadAuth();
  const access = await refreshAccessToken(tokens.refresh_token);
  const summary = { project: PROJECT };

  const services = [
    'identitytoolkit.googleapis.com',
    'securetoken.googleapis.com',
    'fcm.googleapis.com',
    'firebasecloudmessaging.googleapis.com',
    'fcmregistrations.googleapis.com',
    'iam.googleapis.com',
    'cloudresourcemanager.googleapis.com',
    'oauth2.googleapis.com',
    'clientauthconfig.googleapis.com',
    'firebase.googleapis.com',
  ];
  summary.enableApis = {};
  for (const service of services) {
    const result = await api(
      access,
      `https://serviceusage.googleapis.com/v1/projects/${PROJECT}/services/${service}:enable`,
      { method: 'POST', body: '{}' },
    );
    summary.enableApis[service] = result.status;
  }

  const saGet = await api(
    access,
    `https://iam.googleapis.com/v1/projects/${PROJECT}/serviceAccounts/${SA_EMAIL}`,
  );
  if (saGet.status !== 200) {
    const created = await api(
      access,
      `https://iam.googleapis.com/v1/projects/${PROJECT}/serviceAccounts`,
      {
        method: 'POST',
        body: JSON.stringify({
          accountId: SA_ID,
          serviceAccount: { displayName: 'Firebase Admin SDK (Handles)' },
        }),
      },
    );
    summary.saCreate = { status: created.status, message: errMsg(created.json) };
  } else {
    summary.saCreate = { status: 200, existed: true };
  }

  const policy = await api(
    access,
    `https://cloudresourcemanager.googleapis.com/v1/projects/${PROJECT}:getIamPolicy`,
    { method: 'POST', body: '{}' },
  );
  const roles = ['roles/firebase.admin', 'roles/firebasecloudmessaging.admin', 'roles/iam.serviceAccountTokenCreator'];
  if (policy.status === 200 && policy.json.bindings) {
    const bindings = policy.json.bindings;
    const member = `serviceAccount:${SA_EMAIL}`;
    for (const role of roles) {
      let binding = bindings.find((b) => b.role === role);
      if (!binding) {
        binding = { role, members: [] };
        bindings.push(binding);
      }
      if (!binding.members.includes(member)) binding.members.push(member);
    }
    const setPolicy = await api(
      access,
      `https://cloudresourcemanager.googleapis.com/v1/projects/${PROJECT}:setIamPolicy`,
      { method: 'POST', body: JSON.stringify({ policy: { bindings, etag: policy.json.etag } }) },
    );
    summary.iam = { status: setPolicy.status, message: errMsg(setPolicy.json) };
  } else {
    summary.iam = { status: policy.status, message: errMsg(policy.json) };
  }

  const key = await api(
    access,
    `https://iam.googleapis.com/v1/projects/${PROJECT}/serviceAccounts/${SA_EMAIL}/keys`,
    {
      method: 'POST',
      body: JSON.stringify({
        keyAlgorithm: 'KEY_ALG_RSA_2048',
        privateKeyType: 'TYPE_GOOGLE_CREDENTIALS_FILE',
      }),
    },
  );
  summary.saKey = { status: key.status, message: errMsg(key.json) };
  if (key.json.privateKeyData) {
    const decoded = Buffer.from(key.json.privateKeyData, 'base64').toString('utf8');
    fs.writeFileSync(OUT_SA, decoded);
    const parsed = JSON.parse(decoded);
    summary.saFile = {
      projectId: parsed.project_id,
      clientEmail: parsed.client_email,
      written: true,
    };
  }

  const authInit = [];
  const authUrls = [
    [
      'initAuthId',
      `https://identitytoolkit.googleapis.com/v2/projects/${PROJECT}/identityPlatform:initializeAuth`,
      'POST',
      '{}',
    ],
    [
      'initAuthNumber',
      `https://identitytoolkit.googleapis.com/v2/projects/${PROJECT_NUMBER}/identityPlatform:initializeAuth`,
      'POST',
      '{}',
    ],
    [
      'adminInit',
      `https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT_NUMBER}/identityPlatform:initializeAuth`,
      'POST',
      '{}',
    ],
    [
      'configPatch',
      `https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT_NUMBER}/config?updateMask=signIn`,
      'PATCH',
      JSON.stringify({ signIn: { email: { enabled: true, passwordRequired: true } } }),
    ],
  ];
  for (const [label, url, method, body] of authUrls) {
    const result = await api(access, url, { method, body });
    authInit.push({ label, status: result.status, message: errMsg(result.json) });
  }
  summary.authInit = authInit;

  const brandTries = [];
  const brandBodies = [
    [
      'brandCreate',
      `https://clientauthconfig.googleapis.com/v1/projects/${PROJECT_NUMBER}/brands`,
      {
        applicationTitle: 'Handles',
        supportEmail: SUPPORT_EMAIL,
        orgInternalOnly: false,
      },
    ],
    [
      'iapBrand',
      `https://iap.googleapis.com/v1/projects/${PROJECT}/brands`,
      {
        applicationTitle: 'Handles',
        supportEmail: SUPPORT_EMAIL,
      },
    ],
  ];
  for (const [label, url, body] of brandBodies) {
    const result = await api(access, url, { method: 'POST', body: JSON.stringify(body) });
    brandTries.push({ label, status: result.status, message: errMsg(result.json) });
  }
  summary.brands = brandTries;

  const oauthTries = [];
  const oauthPayloads = [
    [
      'clientauthconfigWeb',
      `https://clientauthconfig.googleapis.com/v1/projects/${PROJECT_NUMBER}/clients`,
      {
        clientType: 'WEB',
        displayName: 'Handles Web client',
        redirectUris: [
          `https://${PROJECT}.firebaseapp.com/__/auth/handler`,
          'https://handles-50f24.firebaseapp.com/__/auth/handler',
        ],
        javascriptOrigins: [
          `https://${PROJECT}.firebaseapp.com`,
          `https://${PROJECT}.web.app`,
        ],
      },
    ],
    [
      'clientauthconfigWebNumeric',
      `https://clientauthconfig.googleapis.com/v1/projects/${PROJECT_NUMBER}/clients`,
      {
        clientType: 3,
        displayName: 'Handles Web client',
        redirectUris: [`https://${PROJECT}.firebaseapp.com/__/auth/handler`],
      },
    ],
    [
      'clientauthconfigAndroid',
      `https://clientauthconfig.googleapis.com/v1/projects/${PROJECT_NUMBER}/clients`,
      {
        clientType: 'ANDROID',
        displayName: 'Handles Android client',
        androidPackageName: PACKAGE,
        androidCertificateHash: '5E8F16062EA3CD2C4A0D547876BAA6F38CABF625',
      },
    ],
  ];
  for (const [label, url, body] of oauthPayloads) {
    const result = await api(access, url, { method: 'POST', body: JSON.stringify(body) });
    oauthTries.push({
      label,
      status: result.status,
      message: errMsg(result.json),
      clientPrefix: prefix(result.json.clientId || result.json.client_id),
    });
    if (result.json.clientId || result.json.client_id) {
      summary.createdOAuth = {
        clientPrefix: prefix(result.json.clientId || result.json.client_id),
        hasSecret: Boolean(result.json.clientSecret || result.json.secret),
        type: result.json.clientType || body.clientType,
      };
      if (result.json.clientSecret || result.json.secret) {
        summary.webClient = {
          id: result.json.clientId || result.json.client_id,
          secret: result.json.clientSecret || result.json.secret,
        };
      } else if (!summary.webClient && String(body.clientType).includes('WEB')) {
        summary.webClient = { id: result.json.clientId || result.json.client_id };
      }
    }
  }
  summary.oauthCreate = oauthTries;

  const listOauth = await api(
    access,
    `https://clientauthconfig.googleapis.com/v1/projects/${PROJECT_NUMBER}/clients`,
  );
  summary.oauthList = {
    status: listOauth.status,
    message: errMsg(listOauth.json),
    count: (listOauth.json.clients || listOauth.json.items || []).length,
    prefixes: (listOauth.json.clients || listOauth.json.items || []).slice(0, 8).map((c) => ({
      type: c.clientType || c.type,
      prefix: prefix(c.clientId || c.client_id),
    })),
  };

  if (summary.webClient?.id) {
    const idpCreate = await api(
      access,
      `https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/defaultSupportedIdpConfigs?idpId=google.com`,
      {
        method: 'POST',
        body: JSON.stringify({
          enabled: true,
          clientId: summary.webClient.id,
          clientSecret: summary.webClient.secret || undefined,
        }),
      },
    );
    summary.googleIdpCreate = { status: idpCreate.status, message: errMsg(idpCreate.json) };
    if (idpCreate.status >= 400) {
      const idpPatch = await api(
        access,
        `https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/defaultSupportedIdpConfigs/google.com?updateMask=enabled,clientId,clientSecret`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            enabled: true,
            clientId: summary.webClient.id,
            clientSecret: summary.webClient.secret || undefined,
          }),
        },
      );
      summary.googleIdpPatch = { status: idpPatch.status, message: errMsg(idpPatch.json) };
    }
  }

  const cfg = await api(
    access,
    `https://firebase.googleapis.com/v1beta1/projects/${PROJECT}/androidApps/${encodeURIComponent(ANDROID_APP_ID)}/config`,
  );
  if (cfg.json.configFileContents) {
    const decoded = Buffer.from(cfg.json.configFileContents, 'base64').toString('utf8');
    fs.writeFileSync(OUT_GS, decoded);
    const parsed = JSON.parse(decoded);
    const oauth = parsed.client?.[0]?.oauth_client || [];
    const other = parsed.client?.[0]?.services?.appinvite_service?.other_platform_oauth_client || [];
    summary.googleServices = {
      projectId: parsed.project_info?.project_id,
      package: parsed.client?.[0]?.client_info?.android_client_info?.package_name,
      oauthCount: oauth.length,
      otherOauthCount: other.length,
      oauthPrefixes: [...oauth, ...other].map((c) => ({
        type: c.client_type,
        prefix: prefix(c.client_id),
      })),
    };
  } else {
    summary.googleServices = { status: cfg.status, message: errMsg(cfg.json) };
  }

  const idpGet = await api(
    access,
    `https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/defaultSupportedIdpConfigs/google.com`,
  );
  summary.googleIdpGet = {
    status: idpGet.status,
    enabled: idpGet.json.enabled,
    clientPrefix: prefix(idpGet.json.clientId),
    message: errMsg(idpGet.json),
  };

  if (summary.webClient?.secret) delete summary.webClient.secret;
  if (summary.webClient?.id) summary.webClient.idPrefix = prefix(summary.webClient.id);

  console.log(JSON.stringify(summary, null, 2));
  if (summary.webClient?.id) {
    fs.writeFileSync(
      path.join(__dirname, '../.google-web-client-id.tmp'),
      String(summary.webClient.id),
    );
  }
};

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
