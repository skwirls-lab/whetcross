# One-time setup (Google Cloud Shell)

Everything here is pasted into **Google Cloud Shell** (https://shell.cloud.google.com), one block at a time.
You do not need the Firebase CLI and you do not clone the repository. No service account keys are created:
GitHub signs in to Google Cloud with Workload Identity Federation.

After this setup, every push to `main` runs the tests and deploys the website, security rules, indexes and functions.

> **Status: written from documentation, not yet run against the real project.** Each block is safe to run again.
> If a block prints an error, stop there and check the troubleshooting table at the end before going on.

## Before you start

- You need the **Owner** role on the project `whetcrossbible` (number `318974846505`).
- The project must be on the **Blaze** plan (Cloud Functions requires it). Block 2 shows how to check.
- **Organization policies that can block this design.** Check them first; fixing them needs an organization admin.

```bash
# ---- Block 0: organization policy check (read-only) ----
export PROJECT_ID="whetcrossbible"
for C in iam.allowedPolicyMemberDomains iam.managed.allowedPolicyMembers iam.workloadIdentityPoolProviders \
         gcp.resourceLocations iam.automaticIamGrantsForDefaultServiceAccounts \
         cloudbuild.useComputeServiceAccount cloudbuild.useBuildServiceAccount; do
  echo "== $C"; gcloud org-policies describe "$C" --project="$PROJECT_ID" --effective 2>&1 | sed -n '1,12p'
done
```

| Policy | What it means for this app |
|---|---|
| `iam.allowedPolicyMemberDomains` or `iam.managed.allowedPolicyMembers` (domain restricted sharing) | If either limits members to your own domain, Google blocks "anyone can call this" on Cloud Run, which the app's functions need (the browser calls them; the app itself checks who is signed in). **The deploy will fail at the "set invoker" step, or calls will fail with 403.** Ask your organization admin for an exception on this one project (allow all members for that policy on `whetcrossbible`). This is the one thing in this guide you may not be able to fix alone. |
| `iam.workloadIdentityPoolProviders` | If set, it must allow `https://token.actions.githubusercontent.com`. |
| `gcp.resourceLocations` | Must allow `us-central1`, the `nam5` multi-region and `global` (or change the two values in Block 1). |
| `iam.automaticIamGrantsForDefaultServiceAccounts` | Fine either way. Block 4 grants what is needed explicitly. |
| `cloudbuild.useComputeServiceAccount` / `cloudbuild.useBuildServiceAccount` | These choose which account builds the functions. If the first deploy's build fails on permissions, the troubleshooting table has the fix. |
| Service account key creation disabled | Fine. No keys are used. |

## Block 1: variables

Sets the names used by the other blocks. Run this first in every new Cloud Shell session.

```bash
# ---- Block 1: variables ----
export PROJECT_ID="whetcrossbible"
export GH_REPO="skwirls-lab/whetcross"        # GitHub owner/repo, exact case
export REGION="us-central1"
export FIRESTORE_LOCATION="nam5"
gcloud config set project "$PROJECT_ID"
export PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
export DEPLOY_SA="github-deployer@$PROJECT_ID.iam.gserviceaccount.com"
export RUNTIME_SA="app-functions@$PROJECT_ID.iam.gserviceaccount.com"
export COMPUTE_SA="$PROJECT_NUMBER-compute@developer.gserviceaccount.com"
echo "Project $PROJECT_ID ($PROJECT_NUMBER), repo $GH_REPO"
```

## Block 2: billing check and APIs

Confirms the project can run functions, then switches on the Google services the app uses.

```bash
# ---- Block 2: billing check and APIs ----
gcloud billing projects describe "$PROJECT_ID" --format='value(billingEnabled)'
# Must print True. If it prints False, upgrade to Blaze in the Firebase console
# (gear icon > Usage and billing > Details & settings > Modify plan), then run this block again.

gcloud services enable \
  firebase.googleapis.com firestore.googleapis.com firebaserules.googleapis.com \
  firebasehosting.googleapis.com identitytoolkit.googleapis.com \
  cloudfunctions.googleapis.com run.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com eventarc.googleapis.com pubsub.googleapis.com \
  cloudscheduler.googleapis.com secretmanager.googleapis.com compute.googleapis.com \
  iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com \
  fcm.googleapis.com fcmregistrations.googleapis.com firebaseinstallations.googleapis.com \
  firebaseextensions.googleapis.com cloudbilling.googleapis.com storage.googleapis.com \
  serviceusage.googleapis.com cloudresourcemanager.googleapis.com logging.googleapis.com
```

## Block 3: Firestore database and the web app

Creates the database and registers the web app if they do not exist yet, then prints the web configuration.
The project is already a Firebase project, so nothing is "added to Firebase" here.

```bash
# ---- Block 3: Firestore and web app ----
api() { curl -sS -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "x-goog-user-project: $PROJECT_ID" -H "Content-Type: application/json" "$@"; }

# Firestore (Native mode). Skipped when the default database already exists.
if gcloud firestore databases describe --database='(default)' >/dev/null 2>&1; then
  echo "Firestore database already exists."
else
  gcloud firestore databases create --database='(default)' --location="$FIRESTORE_LOCATION" --type=firestore-native
fi

# Web app. Reuses the first existing one.
APP_ID="$(api "https://firebase.googleapis.com/v1beta1/projects/$PROJECT_ID/webApps" | jq -r '.apps[0].appId // empty')"
if [ -z "$APP_ID" ]; then
  OP="$(api -X POST -d '{"displayName":"WhetCross Web"}' "https://firebase.googleapis.com/v1beta1/projects/$PROJECT_ID/webApps" | jq -r '.name')"
  echo "Creating web app ($OP)..."
  for i in $(seq 1 20); do
    sleep 3
    APP_ID="$(api "https://firebase.googleapis.com/v1beta1/$OP" | jq -r 'select(.done==true) | .response.appId // empty')"
    [ -n "$APP_ID" ] && break
  done
fi
echo "Web app id: $APP_ID"

echo; echo "===== FIREBASE_WEB_CONFIG (copy the one line below) ====="
api "https://firebase.googleapis.com/v1beta1/projects/$PROJECT_ID/webApps/$APP_ID/config" | jq -c .
```

Keep the printed line. It is not a secret; it goes into a GitHub variable in the last step.

## Block 4: service accounts and permissions

Creates two keyless service accounts: one that GitHub uses to deploy, and one that the functions run as.

```bash
# ---- Block 4: service accounts and permissions ----
gcloud iam service-accounts describe "$DEPLOY_SA"  >/dev/null 2>&1 || gcloud iam service-accounts create github-deployer --display-name="GitHub Actions deployer"
gcloud iam service-accounts describe "$RUNTIME_SA" >/dev/null 2>&1 || gcloud iam service-accounts create app-functions   --display-name="Cloud Functions runtime"
sleep 10   # new accounts take a few seconds to be usable

grant() { gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$1" --role="$2" --condition=None --quiet >/dev/null && echo "granted $2 to $1"; }

# Deployer: what the deploy needs for hosting, rules, indexes, and 2nd-gen functions.
# It is deliberately NOT allowed to change project-level permissions.
for ROLE in roles/firebase.admin roles/cloudfunctions.admin roles/run.admin \
            roles/artifactregistry.admin roles/cloudbuild.builds.editor \
            roles/eventarc.admin roles/pubsub.admin roles/cloudscheduler.admin \
            roles/datastore.indexAdmin roles/secretmanager.viewer \
            roles/serviceusage.serviceUsageConsumer roles/serviceusage.serviceUsageAdmin; do
  grant "$DEPLOY_SA" "$ROLE"
done

# The deployer may deploy code that runs as these accounts, and nothing else.
# (The deploy tool also checks the old App Engine account when a project has one.)
for SA in "$RUNTIME_SA" "$COMPUTE_SA" "$PROJECT_ID@appspot.gserviceaccount.com"; do
  if gcloud iam service-accounts describe "$SA" >/dev/null 2>&1; then
    gcloud iam service-accounts add-iam-policy-binding "$SA" \
      --member="serviceAccount:$DEPLOY_SA" --role="roles/iam.serviceAccountUser" --quiet >/dev/null && echo "deployer can act as $SA"
  else echo "skipped $SA (does not exist)"; fi
done

# Runtime: what the functions themselves need.
for ROLE in roles/datastore.user roles/firebaseauth.admin roles/firebasecloudmessaging.admin \
            roles/eventarc.eventReceiver roles/run.invoker roles/logging.logWriter; do
  grant "$RUNTIME_SA" "$ROLE"
done

# Build account (organizations that remove default grants need this).
grant "$COMPUTE_SA" roles/cloudbuild.builds.builder
grant "$COMPUTE_SA" roles/run.invoker
grant "$COMPUTE_SA" roles/eventarc.eventReceiver

# Google-managed service agents that event triggers and schedules rely on. A normal first deploy adds
# these by editing project permissions; the deployer cannot, so they are granted here.
gcloud beta services identity create --service=pubsub.googleapis.com   --project="$PROJECT_ID" >/dev/null 2>&1
gcloud beta services identity create --service=eventarc.googleapis.com --project="$PROJECT_ID" >/dev/null 2>&1
grant "service-$PROJECT_NUMBER@gcp-sa-pubsub.iam.gserviceaccount.com"   roles/iam.serviceAccountTokenCreator
grant "service-$PROJECT_NUMBER@gcp-sa-eventarc.iam.gserviceaccount.com" roles/eventarc.serviceAgent
```

## Block 5: keyless sign-in for GitHub

Lets workflows in **your repository only** act as the deployer account. No key file exists anywhere.

```bash
# ---- Block 5: Workload Identity Federation ----
gcloud iam workload-identity-pools describe github --location=global >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools create github --location=global --display-name="GitHub Actions"

gcloud iam workload-identity-pools providers describe github-oidc --location=global --workload-identity-pool=github >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools providers create-oidc github-oidc \
    --location=global --workload-identity-pool=github \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition="assertion.repository=='$GH_REPO'"

gcloud iam service-accounts add-iam-policy-binding "$DEPLOY_SA" \
  --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/$GH_REPO" --quiet >/dev/null && echo "GitHub repo $GH_REPO can deploy."
```

## Block 6: secrets

Stores the AI key where only the functions can read it. You type the key; it is not shown and not kept in shell history.
If you do not have the OpenRouter key yet, press Enter at the prompt: the AI features stay off until you add it (see "Later").

```bash
# ---- Block 6: secrets ----
put_secret() {  # name, value: creates the secret, or adds a new version if it exists
  if gcloud secrets describe "$1" >/dev/null 2>&1; then printf '%s' "$2" | gcloud secrets versions add "$1" --data-file=- >/dev/null
  else printf '%s' "$2" | gcloud secrets create "$1" --replication-policy=automatic --data-file=- >/dev/null; fi
  gcloud secrets add-iam-policy-binding "$1" --member="serviceAccount:$RUNTIME_SA" --role="roles/secretmanager.secretAccessor" --quiet >/dev/null
  echo "secret $1 ready"
}
read -rs -p "OpenRouter API key (Enter to skip for now): " V; echo
put_secret OPENROUTER_API_KEY "${V:-disabled}"; unset V
gcloud secrets describe RESEND_API_KEY >/dev/null 2>&1 || put_secret RESEND_API_KEY disabled   # email alerts: optional, add later
gcloud secrets describe API_BIBLE_KEY  >/dev/null 2>&1 || put_secret API_BIBLE_KEY  disabled   # licensed translations: optional, add later
```

## Block 7: print the values for GitHub

```bash
# ---- Block 7: values for GitHub ----
echo "GCP_PROJECT_ID   = $PROJECT_ID"
echo "WIF_PROVIDER     = projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/github-oidc"
echo "DEPLOY_SA_EMAIL  = $DEPLOY_SA"
echo "RUNTIME_SA_EMAIL = $RUNTIME_SA"
```

## Console steps (cannot reasonably be scripted)

1. **Sign-in methods.** Firebase console > Build > **Authentication** > Get started (first time) > **Sign-in method** tab.
   Enable **Email/Password** (leave "Email link" off). Enable **Google** and pick a support email. Save.
   (Google sign-in needs an OAuth client that the console creates for you, which is why this is a click and not a command.)
2. **Web push key.** Firebase console > gear icon > **Project settings** > **Cloud Messaging** tab > **Web configuration** >
   Web Push certificates > **Generate key pair**. Copy the "Key pair" value; it becomes `FCM_VAPID_KEY` below.
3. **Billing alert (recommended).** Google Cloud console > Billing > **Budgets & alerts** > Create budget for this project
   (for example $25 a month with alerts at 50%, 90%, 100%).

## GitHub variables

In the GitHub repository: **Settings > Secrets and variables > Actions > Variables tab > New repository variable**.
These are variables, not secrets; none of them is sensitive.

| Variable | Value |
|---|---|
| `GCP_PROJECT_ID` | from Block 7 |
| `WIF_PROVIDER` | from Block 7 |
| `DEPLOY_SA_EMAIL` | from Block 7 |
| `RUNTIME_SA_EMAIL` | from Block 7 |
| `FIREBASE_WEB_CONFIG` | the one-line JSON from Block 3 |
| `FCM_VAPID_KEY` | the key pair from console step 2 |
| `ADMIN_EMAILS` | the email addresses that should be site admins, separated by commas |
| `SUPPORT_EMAIL` | the address shown on the legal pages and used for admin alerts |
| `AI_MODEL` | optional. The OpenRouter model id for the assistant. Default `anthropic/claude-sonnet-4.5` (confirm it exists on OpenRouter). |
| `AI_REVIEW_MODEL` | optional. The model that reviews public devotionals. Same default. |
| `AI_MONTHLY_BUDGET_USD` | optional. Default `25`. The assistant switches itself off for the month when this is reached. |
| `APP_URL` | optional. Only when you move to a custom domain; default is `https://whetcrossbible.web.app`. Used for links in notifications. |
| `APPCHECK_SITE_KEY`, `ENFORCE_APP_CHECK` | optional. See "Later". Leave unset for now. |

## First deploy

1. Merge `build/v1` into `main` on GitHub (open a pull request and merge it, or push `main`).
2. Watch **Actions > Deploy**. The first deploy takes roughly 10 minutes because every function is built.
3. Open `https://whetcrossbible.web.app`, create your account with an address listed in `ADMIN_EMAILS`, and verify the email.
   Sign out and in once; the **Admin** link then appears on the Me page.

## Later

- **Add or change the OpenRouter key:** run Block 1, then Block 6. Then re-run the Deploy workflow (Actions > Deploy > Run workflow) so the functions pick up the new version. Set a spending limit on the key at OpenRouter as well as the budget variable here.
- **Before opening the public devotional library:** with the key in your own terminal environment, run `npm run eval:review` (see `docs/MODERATION.md`).
- **Email alerts (Resend):** run Block 1, then `printf '%s' 'YOUR_KEY' | gcloud secrets versions add RESEND_API_KEY --data-file=-`, and re-run Deploy.
- **App Check (optional hardening):** in the Firebase console open **App Check**, register the web app with **reCAPTCHA Enterprise**, and copy the site key into a GitHub variable `APPCHECK_SITE_KEY`. Deploy once and confirm in the App Check console that requests show as verified. Only then add the variable `ENFORCE_APP_CHECK` with the value `true` and deploy again. Setting it before the site key is live locks everyone out; remove the variable and redeploy to undo.

## Troubleshooting the first deploy

| Error in the Deploy log | Cause | Fix (run Block 1 first) |
|---|---|---|
| `Missing repository variables: ...` | GitHub variables not set | Add them (table above), re-run. |
| `Unable to acquire impersonated credentials` / `Permission 'iam.serviceAccounts.getAccessToken' denied` | Repo name in Block 5 does not match exactly (case matters), or the binding is missing | Check `echo $GH_REPO`, re-run Block 5. |
| `The given credential is rejected by the attribute condition` | Workflow ran from a different repository or fork | Deploy only from `skwirls-lab/whetcross`. |
| `Missing permissions required for functions deploy. You must have permission iam.serviceAccounts.ActAs on service account ...` | Deployer cannot act as the account named | `gcloud iam service-accounts add-iam-policy-binding THE_NAMED_ACCOUNT --member="serviceAccount:$DEPLOY_SA" --role=roles/iam.serviceAccountUser` |
| `Permission denied to enable service [X]` or `API [X] has not been used` | An API was not enabled | `gcloud services enable X` |
| `We failed to modify the IAM policy for the project` followed by a list of `gcloud projects add-iam-policy-binding` commands | A service agent binding is missing | Run the exact commands the log prints (you are Owner; the deployer is not), then re-run Deploy. |
| `Failed to generate service identity` / error on `generateServiceIdentity` | Deployer cannot create a Google service agent | Run the two `gcloud beta services identity create` lines from Block 4 yourself, then re-run Deploy. |
| Error at `set invoker` / `setIamPolicy` for a function, mentioning `allUsers` or "permitted customer" | Domain restricted sharing (see "Before you start") | Organization admin adds the exception; re-run Deploy. |
| `Build failed` with `does not have storage.objects.get` or `artifactregistry.repositories.downloadArtifacts` / `logging.logEntries.create` | The build account lacks its role | `gcloud projects add-iam-policy-binding $PROJECT_ID --member="serviceAccount:$COMPUTE_SA" --role=roles/cloudbuild.builds.builder --condition=None` |
| `Secret ... not found` or `Permission 'secretmanager.versions.access' denied` | Secret missing or not shared with the runtime account | Re-run Block 6. |
| `HTTP Error: 403, The caller does not have permission` during `firestore:indexes` | Deployer lacks the index role | `gcloud projects add-iam-policy-binding $PROJECT_ID --member="serviceAccount:$DEPLOY_SA" --role=roles/datastore.owner --condition=None` |
| Deploy is green, but the app shows "permission denied" or 403 on every action; log has `One or more users named in the policy do not belong to a permitted customer` | Domain restricted sharing blocks public function calls | Organization admin adds an exception for this project on `iam.allowedPolicyMemberDomains`. Then re-run Deploy. |
| `Cloud Scheduler ... location` or `App Engine` errors for scheduled functions | Scheduler not available in region | `gcloud services enable cloudscheduler.googleapis.com`; keep `REGION=us-central1`. |
| `Quota exceeded` for Cloud Run CPU during first deploy | Many functions created at once | Re-run Deploy; it continues where it stopped. |
| Sign-in popup closes with `auth/unauthorized-domain` | Custom domain not authorised | Authentication > Settings > Authorized domains > add the domain. (`whetcrossbible.web.app` is authorised automatically.) |
| Google sign-in shows `auth/operation-not-allowed` | Provider not enabled | Console step 1. |

If a deploy fails with a permission the table does not cover, the log names the permission and the account. Grant the narrowest role that contains it to that account, re-run, and add the row here.
