#!/usr/bin/env bash
# Netlify "ignore" command (netlify.toml [build] ignore). Netlify reads the
# exit code: 0 = skip this build, 1 = build as usual.
#
# Each successful production deploy costs 15 Netlify credits, so a production
# deploy is skipped only when every file changed since the last built commit
# is one the live app never reads. Anything else, and any doubt, builds.
# Deploy Previews and branch deploys cost no credits and always build.
#
# Not deployed: Markdown (specs, notes), docs/, tests/, scripts/ (jobs, imports
# and the landing-page generator run elsewhere; checked: no app/lib/component
# code imports from scripts/), .github/ (GitHub Actions) and design.pen.
# public/ IS deployed (public/site/runtime.js is committed), so it builds.
#
# To force a production build anyway: trigger "Clear cache and deploy site" in
# Netlify, or push a change to any deployed file. Build hooks are never skipped.

if [ "$CONTEXT" != "production" ]; then
  echo "ignore: $CONTEXT build, building"
  exit 1
fi

# The old site (theleadiocrm-old) is still linked to this repo and deployed
# every merge a second time, ~15 credits each (8 Dec). The live app is
# crm.thelead.io, on the site named theleadiocrm. Skip production builds on the
# old site by its NAME only; never match theleadiocrm (the keeper). Previews
# above still build (no credits). Delete this block when the old site is deleted.
if [ "$SITE_NAME" = "theleadiocrm-old" ]; then
  echo "ignore: site theleadiocrm-old is retired, skipping production deploy"
  exit 0
fi

if [ -z "$CACHED_COMMIT_REF" ] || [ -z "$COMMIT_REF" ] || [ "$CACHED_COMMIT_REF" = "$COMMIT_REF" ]; then
  echo "ignore: no earlier built commit to compare with, building"
  exit 1
fi

if ! changed=$(git diff --name-only "$CACHED_COMMIT_REF" "$COMMIT_REF" 2>/dev/null); then
  echo "ignore: cannot diff $CACHED_COMMIT_REF..$COMMIT_REF, building"
  exit 1
fi

if [ -z "$changed" ]; then
  echo "ignore: no file changes, building to be safe"
  exit 1
fi

deployed=$(printf '%s\n' "$changed" | grep -vE '^(docs/|tests/|scripts/|\.github/)|\.md$|^design\.pen$')
if [ -n "$deployed" ]; then
  echo "ignore: deployed files changed, building:"
  printf '%s\n' "$deployed" | head -5
  exit 1
fi

echo "ignore: only non-deployed files changed, skipping production deploy:"
printf '%s\n' "$changed" | head -10
exit 0
