// A network report as `n-dexed install` sends it for a machine behind two
// routers: a NETGEAR it set up by UPnP, and the provider's router in front,
// which has to be set up by hand.

export function sampleNetwork() {
  return {
    situation: 'double_nat',
    localAddress: '192.168.1.20',
    port: 9001,
    externalPort: 9001,
    publicAddress: '203.0.113.7',
    routers: [
      {
        name: 'NETGEAR R7000',
        vendor: 'netgear',
        address: '192.168.1.1',
        adminUrl: 'http://192.168.1.1/',
        internetAddress: '10.0.0.2',
        methods: ['UPnP'],
        forwarding: 'automatic',
        forwardTo: { address: '192.168.1.20', port: 9001 },
        externalPort: 9001,
      },
      {
        name: 'probably a Verizon Fios router',
        vendor: 'verizon',
        address: '10.0.0.1',
        adminUrl: 'http://10.0.0.1/',
        internetAddress: '203.0.113.7',
        forwarding: 'manual',
        forwardTo: { address: '10.0.0.2', port: 9001 },
        externalPort: 9001,
        steps: [
          'Open http://10.0.0.1 and sign in with the admin password on the router label.',
          'Go to Advanced › Security & Firewall › Port Forwarding.',
          'Add a rule: protocol TCP, source port any, destination port 9001, forward to 10.0.0.2, port 9001.',
        ],
        note: 'Some Fios routers call this Applications & Gaming.',
      },
    ],
    explanation: [
      'The router is itself behind another router: its internet-side address, 10.0.0.2, is a private one. Both routers must forward the port.',
    ],
  };
}
