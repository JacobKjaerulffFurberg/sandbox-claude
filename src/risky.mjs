// Files that can run code on a colleague's computer or in CI as soon as they are opened, built or pushed.
const RISKY = [
  [/^\.github\//i, 'runs in GitHub Actions'],
  [/^(?:\.gitlab-ci\.ya?ml|azure-pipelines.*\.ya?ml|\.?circleci\/.*|\.circleci\/.*|jenkinsfile.*|bitbucket-pipelines\.ya?ml|\.travis\.ya?ml|\.buildkite\/.*|\.azuredevops\/.*|\.drone\.ya?ml)$/i, 'runs in CI'],
  [/(?:^|\/)package\.json$/i, 'can run scripts on npm install'],
  [/(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|packages\.lock\.json|poetry\.lock|uv\.lock|cargo\.lock|go\.sum|gemfile\.lock|composer\.lock)$/i, 'changes which packages are installed'],
  [/(?:^|\/)(?:\.npmrc|\.yarnrc(?:\.ya?ml)?|nuget\.config|pip\.conf|\.pnpmfile\.cjs)$/i, 'changes where packages come from'],
  [/(?:^|\/)(?:gnu)?makefile$|\.mk$/i, 'runs when someone uses make'],
  [/\.(?:csproj|fsproj|vbproj|props|targets|sln|slnx)$/i, 'runs in a .NET build'],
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

const SECRET = [
  /(?:^|\/)\.env(?:\.[^/]*)?$/i,
  /\.(?:pem|key|p12|pfx|jks|keystore|kdbx|ovpn|keychain(?:-db)?)$/i,
  /(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)$/i,
  /(?:^|\/)(?:\.netrc|\.pgpass|\.htpasswd|\.git-credentials|\.?credentials(?:\.json)?|\.claude\.json|login data|key4\.db|logins\.json|service-?account[^/]*\.json|secrets?\.(?:json|ya?ml|toml|env))$/i,
  /\.tfstate(?:\.backup)?$/i,
  /(?:^|\/)appsettings\.(?:production|staging|local)\.json$/i,
];
const EXAMPLE = /(?:example|sample|template|dist|test|dummy)/i;

export const looksSecret = (file) => SECRET.some((p) => p.test(file)) && !EXAMPLE.test(file.split('/').at(-1));
