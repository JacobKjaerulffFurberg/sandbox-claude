// What well-known websites are, in the words of a person: nobody knows a name such as "production.cloudfront.docker.com".
// Only exact names, or everything under a name that one company owns. This is only for the eye: it opens nothing.
const KNOWN = {
  'Docker Hub, for the images in a Dockerfile': 'registry-1.docker.io auth.docker.io production.cloudflare.docker.com production.cloudfront.docker.com',
  'Microsoft, for Docker images': 'mcr.microsoft.com *.data.mcr.microsoft.com',
  'GitHub, for Docker images': 'ghcr.io pkg-containers.githubusercontent.com',
  'Google, for Docker images': 'gcr.io',
  'Red Hat, for Docker images': 'quay.io registry.access.redhat.com',
  'Elastic, for Docker images': 'docker.elastic.co docker-auth.elastic.co',
  'GitHub, for code and downloads': 'github.com api.github.com codeload.github.com release-assets.githubusercontent.com',
  'GitLab, for code and downloads': 'gitlab.com',
  'JavaScript packages': 'registry.npmjs.org registry.yarnpkg.com repo.yarnpkg.com jsr.io npm.jsr.io deno.land dl.deno.land',
  'Python packages': 'pypi.org files.pythonhosted.org conda.anaconda.org repo.anaconda.com',
  'Java and Kotlin packages': 'repo.maven.apache.org repo1.maven.org plugins.gradle.org plugins-artifacts.gradle.org services.gradle.org',
  '.NET packages': 'api.nuget.org builds.dotnet.microsoft.com',
  'Go packages': 'proxy.golang.org sum.golang.org',
  'Rust packages': 'index.crates.io static.crates.io crates.io',
  'Ruby packages': 'rubygems.org index.rubygems.org',
  'PHP packages': 'repo.packagist.org packagist.org',
  'Elixir packages': 'hex.pm repo.hex.pm builds.hex.pm',
  'Dart and Flutter packages': 'pub.dev',
  'R packages': 'cloud.r-project.org p3m.dev',
  'Linux packages': 'deb.debian.org security.debian.org ports.ubuntu.com archive.ubuntu.com security.ubuntu.com dl-cdn.alpinelinux.org mirrors.fedoraproject.org cdn-ubi.redhat.com',
};
const names = new Map(Object.entries(KNOWN).flatMap(([what, hosts]) => hosts.split(' ').map((host) => [host, what])));
export const whatIs = (host) => names.get(host) ?? names.get(host.replace(/^[^.]+/, '*')) ?? null;

// Git downloads code with a request that looks like an upload. On these sites, that one address only gives code out.
export const GIT_SITES = new Set(['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org']);
