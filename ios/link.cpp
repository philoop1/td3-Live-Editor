// Ableton Link 3.1.3 (GPL v2 or later), see link.h. build.sh fetches it.
#define LINK_PLATFORM_UNIX 1
#define LINK_PLATFORM_MACOSX 1
#include <ableton/Link.hpp>
#include "link.h"
#include <arpa/inet.h>
#include <cerrno>
#include <memory>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

namespace {
constexpr double bar = 4;
std::unique_ptr<ableton::Link> own, other;    // made when first switched on: until then nothing touches the network
std::chrono::microseconds micros(double host) { return std::chrono::microseconds(std::llround(host * 1000)); }
void tempo(ableton::Link& link, double bpm) {
    auto s = link.captureAppSessionState();
    s.setTempo(bpm, link.clock().micros());
    link.commitAppSessionState(s);
}
}
void td3_link_enable(bool on, double bpm) {
    if (!own) { if (!on) return; own = std::make_unique<ableton::Link>(bpm); }
    if (on && !own->isEnabled()) tempo(*own, bpm);
    own->enable(on);
}
void td3_link_tempo(double bpm) { if (own) tempo(*own, bpm); }
void td3_link_zero(double host) {
    if (!own || own->numPeers() > 0) return;
    auto s = own->captureAppSessionState();
    s.requestBeatAtTime(0, micros(host), bar);
    own->commitAppSessionState(s);
}
TD3Link td3_link_at(double host) {
    if (!own) return { false, 0, 120, 0 };
    const auto s = own->captureAppSessionState();
    return { own->isEnabled(), int(own->numPeers()), s.tempo(), s.beatAtTime(micros(host), bar) };
}
int td3_link_inside(void) {
    // Link's way of finding others, on the device's own inner network and with a port of its own
    struct Socket { int s = socket(AF_INET, SOCK_DGRAM, 0); ~Socket() { if (s >= 0) close(s); } } in, out;
    const auto failed = [] { return errno ? errno : -1; };
    if (in.s < 0 || out.s < 0) return failed();
    const int yes = 1;
    setsockopt(in.s, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof yes); setsockopt(in.s, SOL_SOCKET, SO_REUSEPORT, &yes, sizeof yes);
    sockaddr_in to{}; to.sin_family = AF_INET; to.sin_port = htons(20818); to.sin_addr.s_addr = inet_addr("224.76.78.75");
    if (bind(in.s, reinterpret_cast<const sockaddr*>(&to), sizeof to)) return failed();
    ip_mreq group{}; group.imr_multiaddr = to.sin_addr; group.imr_interface.s_addr = htonl(INADDR_LOOPBACK);
    if (setsockopt(in.s, IPPROTO_IP, IP_ADD_MEMBERSHIP, &group, sizeof group)) return failed();
    if (setsockopt(out.s, IPPROTO_IP, IP_MULTICAST_IF, &group.imr_interface, sizeof group.imr_interface)) return failed();
    const unsigned char loop = 1; setsockopt(out.s, IPPROTO_IP, IP_MULTICAST_LOOP, &loop, sizeof loop);
    if (sendto(out.s, "TD-3", 4, 0, reinterpret_cast<const sockaddr*>(&to), sizeof to) != 4) return failed();
    pollfd wait{ in.s, POLLIN, 0 };
    return poll(&wait, 1, 300) > 0 ? 0 : -1;
}
void td3_link_test(double bpm) {
    if (!(bpm > 0)) { other.reset(); return; }
    if (!other) { other = std::make_unique<ableton::Link>(bpm); other->enable(true); }
    else tempo(*other, bpm);
}
