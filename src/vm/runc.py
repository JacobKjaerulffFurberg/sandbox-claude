#!/usr/bin/python3 -I
# Lets containers in this sandbox use the websites that the person allowed. Written by sandbox.
# Docker starts every container, and every step of a build, with "runc". This one stands in front of it: it tells the
# program inside where the sandbox's network is, and which certificate to trust. Then the real runc goes on as always.
# Nothing is written into an image, and what a Dockerfile or a compose file sets itself always wins.
# It opens nothing: the network rules on the person's computer decide, for containers too.
import glob, json, os, subprocess, sys

REAL = "/usr/bin/runc"
TRUSTED = "/etc/ssl/certs/ca-certificates.crt"
JAVA_TRUSTED = "/var/lib/sandbox/trusted.p12"
HOST, PORT = "gateway.docker.internal", "3128"
# /dev is made new for every container, so this never ends up in an image.
INSIDE, JAVA_INSIDE = "/dev/sandbox-trusted.crt", "/dev/sandbox-trusted.p12"
WITH_VALUE = {"--root", "--log", "--log-format", "--criu", "--rootless"}


# Containers find each other by name. Those calls must not go to the sandbox's network.
def own_names():
    names = {"localhost", "127.0.0.1", "::1", "host.docker.internal"}
    for file in glob.glob("/var/lib/docker/containers/*/config.v2.json"):
        try:
            with open(file) as f:
                box = json.load(f)
            config = box.get("Config") or {}
            names |= {box.get("Name", "").strip("/"), config.get("Hostname"), (config.get("Labels") or {}).get("com.docker.compose.service")}
            for network in ((box.get("NetworkSettings") or {}).get("Networks") or {}).values():
                names |= set((network or {}).get("Aliases") or [])
        except (OSError, ValueError):
            pass  # a container that was just removed
    return sorted(n for n in names if n)


# Java has its own list of certificates, in its own format.
def java_list():
    if not os.path.exists(JAVA_TRUSTED) or os.path.getmtime(JAVA_TRUSTED) < os.path.getmtime(TRUSTED):
        os.makedirs(os.path.dirname(JAVA_TRUSTED), exist_ok=True)
        mine = f"{JAVA_TRUSTED}.{os.getpid()}"
        subprocess.run(["openssl", "pkcs12", "-export", "-nokeys", "-in", TRUSTED, "-jdktrust", "anyExtendedKeyUsage", "-passout", "pass:changeit", "-out", mine],
                       check=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        os.chmod(mine, 0o644)
        os.replace(mine, JAVA_TRUSTED)
    return JAVA_TRUSTED


# A build needs the network for everything. A running container gets it for https only: a call to http:// is nearly always
# meant for itself or for another container, and small images such as Alpine send even "localhost" to a proxy.
def additions(has_java, is_build=False):
    names = own_names()
    proxy, skip = f"http://{HOST}:{PORT}", ",".join(names)
    add = {k: INSIDE for k in ("SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS", "REQUESTS_CA_BUNDLE", "PIP_CERT", "CURL_CA_BUNDLE", "GIT_SSL_CAINFO", "CARGO_HTTP_CAINFO")}
    add |= {k: proxy for k in ("HTTPS_PROXY", "https_proxy", *(("HTTP_PROXY", "http_proxy") if is_build else ()))}
    add |= {"NO_PROXY": skip, "no_proxy": skip, "NODE_USE_ENV_PROXY": "1"}
    add["NUGET_CERT_REVOCATION_MODE"] = "offline"  # else .NET tries several more websites, and goes on without them
    if has_java:
        options = [f"-D{s}.proxy{k}={v}" for s in (("http", "https") if is_build else ("https",)) for k, v in (("Host", HOST), ("Port", PORT))]
        options += [f"-Dhttp.nonProxyHosts={'|'.join(names)}", f"-Djavax.net.ssl.trustStore={JAVA_INSIDE}", "-Djavax.net.ssl.trustStoreType=PKCS12", "-Djavax.net.ssl.trustStorePassword=changeit"]
        add["JAVA_TOOL_OPTIONS"] = " ".join(options)
        # Maven looks at the proxy of Java only when it is told to.
        add["MAVEN_ARGS"] = "-Daether.transport.http.useSystemProperties=true -Daether.connector.http.useSystemProperties=true"
    return add


def change(file, work):
    with open(file) as f:
        spec = json.load(f)
    work(spec)
    with open(file, "w") as f:
        json.dump(spec, f)


def add_env(process, add):
    env = dict(e.split("=", 1) for e in process.get("env") or [] if "=" in e)
    own_java = env.get("JAVA_TOOL_OPTIONS")
    if own_java and "JAVA_TOOL_OPTIONS" in add and add["JAVA_TOOL_OPTIONS"] not in own_java:
        env["JAVA_TOOL_OPTIONS"] = f"{add['JAVA_TOOL_OPTIONS']} {own_java}"  # often only about memory. The last one wins.
    process["env"] = [f"{k}={v}" for k, v in {**add, **env}.items()]


def start(spec, is_build=False):
    mounts = [(TRUSTED, INSIDE)]
    try:
        mounts.append((java_list(), JAVA_INSIDE))
    except (OSError, subprocess.SubprocessError):
        pass
    add_env(spec["process"], additions(len(mounts) > 1, is_build))
    spec["mounts"] = (spec.get("mounts") or []) + [{"destination": to, "type": "bind", "source": of, "options": ["bind", "ro"]} for of, to in mounts]


def value_of(args, *names):
    for i, arg in enumerate(args):
        if arg in names and i + 1 < len(args):
            return args[i + 1]
        for name in names:
            if arg.startswith(name + "="):
                return arg[len(name) + 1:]
    return None


def command_of(args):
    i = 0
    while i < len(args) and args[i].startswith("-"):
        i += 2 if args[i] in WITH_VALUE else 1
    return (args[i], args[i + 1:]) if i < len(args) else (None, [])


def main():
    args = sys.argv[1:]
    try:
        command, rest = command_of(args)
        if command in ("create", "run"):
            bundle = value_of(rest, "--bundle", "-b") or "."
            change(os.path.join(bundle, "config.json"), lambda spec: start(spec, "buildkit" in os.path.abspath(bundle)))
        elif command == "exec" and value_of(rest, "--process", "-p"):
            change(value_of(rest, "--process", "-p"), lambda process: add_env(process, additions(os.path.exists(JAVA_TRUSTED))))
    except Exception as error:  # a container without internet is better than no container
        try:
            with open("/var/log/sandbox-docker.log", "a") as log:
                print(repr(error), file=log)
        except OSError:
            pass
    os.execv(REAL, ["runc", *args])


if __name__ == "__main__":
    main()
