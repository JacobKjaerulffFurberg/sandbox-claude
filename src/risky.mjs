// Files that can run code on a colleague's computer or in CI as soon as they are opened, built or pushed.
const RISKY = [
  [/(?:^|\/)\.github\//i, 'runs in GitHub Actions'],
  // In any folder: a project with several parts keeps these beside each part.
  [/(?:^|\/)(?:\.gitlab-ci[^/]*\.ya?ml|azure-pipelines[^/]*\.ya?ml|jenkinsfile[^/]*|bitbucket-pipelines\.ya?ml|\.travis\.ya?ml|\.drone\.ya?ml|appveyor\.ya?ml|cloudbuild\.ya?ml|buildspec[^/]*\.ya?ml)$/i, 'runs in CI'],
  [/(?:^|\/)(?:\.?circleci|\.buildkite|\.azuredevops|\.azure-pipelines|\.gitlab|\.woodpecker|\.tekton|\.teamcity)\//i, 'runs in CI'],
  [/(?:^|\/)(?:ci|\.ci|pipelines?|\.pipelines?)\/(?:.*\/)?[^/]*\.(?:ya?ml|groovy|json)$/i, 'may run in CI'],
  [/(?:^|\/)package\.json$/i, 'can run scripts on npm install'],
  [/(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|packages\.lock\.json|poetry\.lock|uv\.lock|cargo\.lock|go\.sum|gemfile\.lock|composer\.lock)$/i, 'changes which packages are installed'],
  [/(?:^|\/)(?:\.npmrc|\.yarnrc(?:\.ya?ml)?|nuget\.config|pip\.conf|\.pnpmfile\.cjs)$/i, 'changes where packages come from'],
  [/(?:^|\/)(?:gnu)?makefile$|\.mk$/i, 'runs when someone uses make'],
  [/\.(?:csproj|fsproj|vbproj|props|targets|sln|slnx|rsp)$|(?:^|\/)(?:global\.json|dotnet-tools\.json)$/i, 'runs in a .NET build'],
  [/(?:^|\/)launchsettings\.json$/i, 'decides what starts when you run the project'],
  [/(?:^|\/)(?:[^/]+\.(?:config|conf)\.[cm]?[jt]s|\.[\w-]+rc\.[cm]?js|(?:gulp|grunt)file\.[cm]?[jt]s|angular\.json|project\.json|workspace\.json|nx\.json|turbo\.json|lerna\.json)$/i, 'runs in a build or test'],
  [/\.(?:tf|tfvars|hcl|bicep)$|(?:^|\/)(?:chart\.ya?ml|kustomization\.ya?ml)$|(?:^|\/)(?:helm|charts|k8s|kubernetes)\/.*\.(?:ya?ml|tpl)$/i, 'changes servers when it is used'],
  [/(?:^|\/)(?:setup\.py|pyproject\.toml|conftest\.py|build\.rs|build\.gradle(?:\.kts)?|pom\.xml|rakefile|gemfile|justfile|taskfile\.ya?ml)$/i, 'runs in a build or test'],
  [/(?:^|\/)(?:dockerfile[^/]*|[^/]*\.dockerfile|(?:docker-)?compose[^/]*\.ya?ml)$/i, 'runs when a container is built or started'],
  [/(?:^|\/)\.(?:vscode|idea|devcontainer|zed)\//i, 'can run when the project is opened in an editor'],
  [/(?:^|\/)(?:project\.godot|plugin\.cfg|addons\/.*)$|\.gdextension$/i, 'can run when the project is opened in Godot'],
  [/(?:^|\/)\.claude\//i, 'changes what Claude does in this project'],
  [/(?:^|\/)(?:claude\.md|agents\.md|\.mcp\.json|\.cursorrules)$/i, 'changes what AI tools do in this project'],
  [/(?:^|\/)(?:\.husky|\.githooks|hooks)\//i, 'may be a Git hook'],
  [/(?:^|\/)(?:\.pre-commit-config\.ya?ml|lefthook\.ya?ml)$/i, 'sets up Git hooks'],
  [/(?:^|\/)(?:\.gitmodules|\.gitattributes)$/i, 'changes how Git handles this project'],
  [/(?:^|\/)\.envrc$/i, 'runs when someone enters the folder'],
  [/\.(?:sh|bash|zsh|fish|command|ps1|psm1|bat|cmd|vbs|applescript|scpt)$/i, 'is a script'],
];

export const riskOf = (file) => RISKY.find(([pattern]) => pattern.test(file))?.[1] ?? null;

// Pictures, sound, video, fonts and 3D models are never text. Anything else that Git can't show may hide code.
const MEDIA = /\.(?:png|jpe?g|gif|webp|bmp|ico|icns|tga|exr|hdr|psd|mp3|ogg|wav|flac|m4a|mp4|webm|mov|ttf|otf|woff2?|glb|blend|fbx|pdf)$/i;
export const canHideCode = (file) => !MEDIA.test(file);

// Files with these names hold a key or a password, whatever else is in the name.
const KEY = [
  /\.(?:pem|key|ppk|p12|pfx|jks|keystore|kdbx|ovpn|keychain(?:-db)?)$/i,
  /(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?(?:[ ._-](?!(?:.*\.)?pub$)[^/]*)?$/i, // also id_ed25519_work, but not the public half
  /(?:^|\/)(?:[^/]*\.)?kubeconfig(?:[._-][^/]*)?$/i,
  /(?:^|\/)[^/]*firebase-adminsdk[^/]*\.json$/i,
  /(?:^|\/)(?:1password|bitwarden|lastpass|dashlane|keepass)[^/]*\.(?:csv|json|xml|1pux|zip)$/i, // what a password program exports
  /(?:^|\/)(?:\.vault-token|\.pypirc|\.netrc|_netrc|\.pgpass|\.htpasswd|\.git-credentials|\.my\.cnf|\.s3cfg|\.boto|\.dockercfg|\.terraformrc|terraform\.rc|credentials\.tfrc\.json|\.claude\.json|login data|key4\.db|logins\.json)$/i,
  /(?:^|\/)\.m2\/settings[^/]*\.xml$/i,
  /(?:^|\/)\.[\w-]*_history$/i, // what was typed in a terminal, often with a password in it
];
const SECRET = [
  /(?:^|\/)\.env(?:rc|[ ._-][^/]*)?$/i,
  /(?:^|\/)[^/]+\.env$/i, // such as prod.env
  /(?:^|\/)\.dev\.vars(?:\.[^/]*)?$/i,
  /(?:^|\/)(?:my[ ._-]?)?(?:passwords?|passwd|secrets?|credentials|token|api[ ._-]?keys?)(?:[ ._-][^/]*)?\.(?:txt|csv|tsv|xlsx?|numbers|rtf|docx?|ya?ml|toml|ini|env)$/i,
  /(?:^|\/)(?:\.?credentials(?:\.json)?|service-?account[^/]*\.json|secrets?\.(?:json|ya?ml|toml|env))$/i,
  /\.tfstate(?:\.backup)?$/i,
  /\.tfvars(?:\.json)?$/i,
  /(?:^|\/)appsettings\.(?:production|staging|local)\.json$/i,
];
// As a word of its own: "latest" is not a test.
const EXAMPLE = /(?:^|[._-])(?:examples?|samples?|templates?|dist|tests?|dummy)(?=[._-]|$)/i;

export const looksSecret = (file) => KEY.some((p) => p.test(file)) || (SECRET.some((p) => p.test(file)) && !EXAMPLE.test(file.split('/').at(-1)));

// Settings that often hold a sign-in, and often don't. So here it matters what is in them.
const SETTINGS = /(?:^|\/)(?:\.npmrc|\.yarnrc(?:\.ya?ml)?|nuget(?:\.[\w-]+)?\.config|gradle\.properties|appsettings(?:\.[\w-]+)*\.json|pip\.(?:conf|ini)|poetry\.toml|bunfig\.toml|(?:web|app)(?:\.[\w-]+)?\.config|connectionstrings\.config|local\.settings\.json|(?:application|bootstrap)(?:-[\w-]+)?\.(?:ya?ml|properties)|database\.ya?ml|wp-config\.php|local_settings\.py)$/i;
export const mayHoldLogin = (file) => SETTINGS.test(file);
// A password or token with something filled in. "${TOKEN}", "%TOKEN%" and "<token>" are only places to fill in.
const LOGIN = /(?:_auth|password|passwd|pwd|secret|token|api[-_]?key|account[-_]?key|access[-_]?key|credentials?)[\w.-]*["']?\s*(?:value\s*)?[=:]\s*["']?(?![$%<\s"'{[]|(?:true|false|null)\b)[^\s"'<>;,]{4,}|:\/\/[^\s/:@"']+:[^\s/@"'$%{]{3,}@/i;
export const holdsLogin = (text) => LOGIN.test(text);

// What is a key whatever the name of the file is: a private key with something in it, and the tokens of well-known services.
const KEY_TEXT = [
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----(?:\s|\\[nr])+(?:[\w-]+: [^\n]*(?:\s|\\[nr])+)*[A-Za-z0-9+/=]{16}/,
  /^PuTTY-User-Key-File-\d/m,
  /(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60}|glpat-[\w-]{20}|sk-ant-[a-z0-9]+-[\w-]{40}|xox[abprs]-[\w-]{20}|[sr]k_live_[A-Za-z0-9]{20}|npm_[A-Za-z0-9]{36}|AIza[\w-]{35}|hvs\.[\w-]{24})/,
  /aws_?secret_?access_?key["']?\s*[=:]\s*["']?(?![A-Za-z0-9/+]*EXAMPLE)[A-Za-z0-9/+]{40}/i,
];
export const holdsKey = (text) => KEY_TEXT.some((p) => p.test(text));
