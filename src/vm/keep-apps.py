# Runs for as long as the panel shows an app of this sandbox: it keeps the machine awake, and makes an app that only listens
# on "localhost" reachable from the person's computer. It ends when the apps are gone for a while, or the panel is.
# Prints the ports that answer, each time that changes.
import asyncio, os, re, sys, threading

ports = [int(p) for p in sys.argv[1:]]
# The addresses of this machine on its network, where requests from the person's computer arrive.
addresses = set(re.findall(r"\|-- (\S+)\n\s+/32 host LOCAL", open("/proc/net/fib_trie").read()))
addresses = [a for a in addresses if not a.startswith("127.")]


# Who listens on a port: "open" for everyone, or "local" for this machine only.
def listening():
    found = {}
    for file, own in (("/proc/net/tcp", {"0100007F"}), ("/proc/net/tcp6", {"0" * 24 + "01000000", "0000000000000000FFFF00000100007F"})):
        try:
            rows = open(file).read().splitlines()[1:]
        except OSError:
            continue
        for row in rows:
            _, where, _, state = row.split()[:4]
            address, port = where.split(":")
            port = int(port, 16)
            if state == "0A" and port in ports:
                found.setdefault(port, set()).add("local" if address in own else address)
    return found


async def pipe(reader, writer):
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
    except OSError:
        pass
    finally:
        writer.close()


async def main():
    bridges = {}
    before = None
    idle = 0
    while idle < 120:
        found = listening()
        for port in ports:
            if "local" in found.get(port, ()) and port not in bridges:
                async def join(reader, writer, port=port):
                    for host in ("127.0.0.1", "::1"):
                        try:
                            there = await asyncio.open_connection(host, port)
                            break
                        except OSError:
                            there = None
                    if not there:
                        return writer.close()
                    await asyncio.gather(pipe(reader, there[1]), pipe(there[0], writer))
                try:
                    bridges[port] = await asyncio.start_server(join, addresses, port)
                except OSError:
                    pass  # it listens for everyone too, or another panel does this already
            elif "local" not in found.get(port, ()) and port in bridges:
                bridges.pop(port).close()
        up = sorted(found)
        if up != before:
            print(",".join(map(str, up)), flush=True)
        before = up
        idle = 0 if up else idle + 1
        await asyncio.sleep(1)


def gone():
    sys.stdin.buffer.read()
    os._exit(0)


threading.Thread(target=gone, daemon=True).start()
asyncio.run(main())
