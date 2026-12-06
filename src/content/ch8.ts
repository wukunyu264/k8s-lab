import { actedOn, findCertificate, findIssuer, findTlsSecret, observed } from '../sim/cluster'
import type { Chapter } from './types'

function observedShopTls(result: 'success' | 'host-mismatch') {
  return observed('tls', (entry) => entry.kind === 'ingress-request' &&
    entry.scheme === 'https' && entry.host === 'shop.sim.k8slab.io' && entry.path === '/shop' &&
    (result === 'success' ? entry.status === 200 : entry.hostMismatch))
}

export const chapterTls: Chapter = {
  slug: 'tls',
  index: 8,
  minutes: 16,
  title: { zh: 'HTTPS 与 cert-manager：证书不该是手工活', en: 'HTTPS and cert-manager: certificates should not be manual work' },
  subtitle: {
    zh: '签发、挂载、自动续期，以及「证书 Ready 了但还是报错」',
    en: 'Issuing, wiring, auto-renewal — and "the certificate is Ready but the browser still fails"',
  },
  sections: [
    {
      id: 'why',
      heading: { zh: 'HTTPS 解决两个不同的问题', en: 'HTTPS solves two different problems' },
      body: {
        zh: [
          '加密：让别人看不到你和客户之间传了什么。身份：让客户确认他连的确实是你，而不是某个中间人。',
          '加密靠密钥交换，身份靠证书。证书由受信任的机构（CA）签发，里面写着「这个公钥属于 shop.sim.k8slab.io，有效期到某天」。浏览器内置了受信任 CA 的列表，对不上就红锁。',
          '所以一张证书其实有三件事要管：域名对不对、有没有过期、签发者是否受信任。少一样，浏览器就不干。',
        ],
        en: [
          'Encryption stops anyone from reading what you and your customer exchange. Identity proves the customer really is talking to you and not to someone in the middle.',
          'Encryption comes from key exchange; identity comes from a certificate. A CA signs a statement like "this public key belongs to shop.sim.k8slab.io until some date". Browsers ship a list of trusted CAs and show a red lock when the chain does not match.',
          'So a certificate has three things to manage: does the name match, is it still valid, and is the issuer trusted. Miss one and the browser refuses.',
        ],
      },
      analogy: {
        title: { zh: '带公章的身份证明', en: 'An ID card with an official stamp' },
        text: {
          zh: '证书像一张盖了公章的介绍信：上面写着你是谁、有效到哪天。章是 CA 盖的，办公楼前台（浏览器）认得那个章。名字写错、过期了、或者章是假的，前台就不让你进。前端报的那些 x509 错误，其实都是这三种情况之一。',
          en: 'A certificate is like a stamped letter of introduction: it says who you are and how long it is valid. The CA is the stamp, and the browser is the front desk that recognises it. Wrong name, expired, or a forged stamp — and the desk says no. Every x509 error you will see is one of those three.',
        },
      },
    },
    {
      id: 'cert-manager',
      anim: 'tls',
      heading: { zh: 'cert-manager：把申请证书变成声明式', en: 'cert-manager: making issuance declarative' },
      body: {
        zh: [
          '手工申请证书的流程是：生成私钥 → 提交 CSR → 完成域名验证（HTTP-01 或 DNS-01）→ 下载证书 → 存成 Secret → 挂到 Ingress → 90 天后忘了续期 → 线上红锁。',
          'cert-manager 把这套流程变成几个对象：「Issuer/ClusterIssuer」（去哪申请、怎么验证）、「Certificate」（我要哪些域名、存到哪个 Secret），剩下的它自己去做。',
          '签发成功后，证书会以 `kubernetes.io/tls` 类型的 Secret 出现（tls.crt + tls.key）。Ingress 只需要引用这个 Secret 的名字，不需要知道证书是怎么来的。',
        ],
        en: [
          'Manual certificate handling looks like: generate a key → submit a CSR → pass domain validation (HTTP-01 or DNS-01) → download the cert → store it as a Secret → wire it into the Ingress → forget to renew in 90 days → red lock in production.',
          'cert-manager turns that into a few objects: an Issuer/ClusterIssuer (where to ask and how to prove ownership) and a Certificate (which names I want, which Secret to write). Everything else is its job.',
          'Once issued, the certificate appears as a Secret of type `kubernetes.io/tls` (tls.crt + tls.key). The Ingress just references the Secret name and never needs to know where it came from.',
        ],
      },
      code: {
        title: { zh: '两个对象就是全部的申请流程', en: 'Two objects are the whole request' },
        yaml: `apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: letsencrypt
spec:
  acme:
    server: https://acme-v02.api.letsencrypt.org/directory
    privateKeySecretRef:
      name: letsencrypt-account-key
    solvers:
      - http01:
          ingress:
            ingressClassName: nginx
---
apiVersion: cert-manager.io/v1
kind: Certificate
metadata:
  name: shop-cert
  namespace: tenant-a
spec:
  secretName: shop-tls
  dnsNames:
    - shop.sim.k8slab.io
  issuerRef:
    name: letsencrypt
    kind: ClusterIssuer`,
      },
    },
    {
      id: 'wire',
      heading: { zh: '挂到 Ingress 上：三行 YAML', en: 'Wiring it up: three lines of YAML' },
      body: {
        zh: [
          'Ingress 的 tls 段只有两件事：这些域名用哪个 Secret。同一个 Ingress 可以同时服务 80 和 443 —— 80 上通常加一条跳转规则，或者干脆只暴露 443。',
          '注意 Secret 必须在 Ingress 同一个 namespace。很多人证书明明签好了，却因为跨 namespace 引用而一直红锁。',
          '顺序也很重要：证书没 Ready 之前不要挂上去，否则那段时间访问是 TLS 握手失败 —— 滚动更新那一章的教训在这里同样适用：先准备好，再切换。',
        ],
        en: [
          'The tls block only says: for these hosts, use this Secret. One Ingress can serve both 80 and 443 — usually 80 redirects, or you only expose 443.',
          'Note the Secret must live in the same namespace as the Ingress. Plenty of teams issue a perfectly good certificate and still get a red lock because the reference crosses namespaces.',
          'Order matters too: do not point the Ingress at the Secret before it exists, or you get handshake failures for that window. Same lesson as the rolling update chapter: prepare first, then switch.',
        ],
      },
      code: {
        title: { zh: '这就是 HTTPS 的全部接线', en: 'This is the whole HTTPS wiring' },
        yaml: `spec:
  tls:
    - hosts:
        - shop.sim.k8slab.io
      secretName: shop-tls
  rules:
    - host: shop.sim.k8slab.io
      http:
        paths:
          - path: /shop
            pathType: Prefix
            backend:
              service:
                name: tenant-a-web
                port:
                  number: 80`,
      },
    },
    {
      id: 'renew',
      heading: { zh: '90 天与 30 天：续期是设计出来的', en: '90 days and 30 days: renewal is the design' },
      body: {
        zh: [
          'Let\'s Encrypt 的证书只有 90 天有效期，而且这个期限还在继续缩短。这不是坑，而是设计使然：短期证书让吊销变得不必要。',
          '对应的策略是自动续期：cert-manager 默认在剩余 30 天时开始续期，续期成功后重写 Secret，Ingress 下一次握手就用新证书 —— 全程不重启、不改配置。',
          '风险点在于「自动」这件事会悄悄坏掉：ACME 验证需要外部能访问你的 /.well-known/acme-challenge 路径，如果网络策略、防火墙或 DNS 变了，续期会失败，而失败通常只在 90 天到期那一刻才被发现。',
          '所以生产上一定要监控证书的 notAfter，而不是等浏览器告诉你。',
        ],
        en: [
          'Let\'s Encrypt certificates last 90 days, and that window keeps shrinking. That is not a trap, it is the design: short-lived certificates make revocation unnecessary.',
          'The matching strategy is automatic renewal: cert-manager renews when 30 days remain, rewrites the Secret, and the next handshake picks up the new certificate — no restarts, no config changes.',
          'The risk is that "automatic" quietly stops working: ACME validation needs the outside world to reach /.well-known/acme-challenge on your host. Change a network policy, a firewall or DNS and renewal fails — usually discovered the day the 90 days run out.',
          'So monitor notAfter, rather than letting a browser tell you.',
        ],
      },
      tip: {
        zh: '这条实验里 `kubectl simulate certificate-expiry` 是模拟器专用命令：它把证书的到期时间挪到 5 天后，让你不用等 60 天就能看见自动续期。',
        en: '`kubectl simulate certificate-expiry` is a simulator-only command: it moves the expiry to 5 days from now so you can watch auto-renewal without waiting 60 days.',
      },
    },
    {
      id: 'debug',
      heading: { zh: '证书 Ready 了，浏览器还是红锁', en: 'The certificate is Ready and the browser still complains' },
      body: {
        zh: [
          '第一种：域名不匹配。证书签的是 www.example.com，用户在访问 shop.example.com。cert-manager 的状态是 Ready（它只管签发），错的是 dnsNames。',
          '第二种：Secret 名字写错或 namespace 不对，Ingress 加载的是一个旧证书，甚至加载失败退回自签证书。',
          '第三种：证书过期，通常是自动续期失败留下的现场。',
          '排查顺序：get certificate 看 Ready 和 dnsNames → describe certificate 看到期时间和 Secret → 用 curl -v 看服务端实际返回的证书是谁的。',
        ],
        en: [
          'One: the name does not match. The certificate is for www.example.com while users visit shop.example.com. cert-manager says Ready — it only issues; the wrong part is dnsNames.',
          'Two: the Secret name or namespace is wrong, so the Ingress loads a stale certificate or falls back to a self-signed one.',
          'Three: the certificate expired, usually the aftermath of a failed renewal.',
          'Debug order: get certificate for Ready and dnsNames → describe certificate for expiry and Secret → curl -v to see which certificate the server actually presents.',
        ],
      },
      table: {
        headers: { zh: ['报错', '含义', '先查什么'], en: ['Error', 'Meaning', 'Look at first'] },
        rows: [
          {
            zh: ['no alternative certificate subject name matches', '证书上的域名和你访问的域名不一致', 'Certificate 的 dnsNames'],
            en: ['no alternative certificate subject name matches', 'the names on the certificate differ from the host you called', 'the Certificate dnsNames'],
          },
          {
            zh: ['certificate has expired', '过期了，通常是续期失败', 'describe certificate 的 Not After 和事件'],
            en: ['certificate has expired', 'expired — usually a failed renewal', 'Not After and the events on describe certificate'],
          },
          {
            zh: ['unable to get local issuer certificate', 'Secret 不存在或不是 kubernetes.io/tls 类型', 'Ingress 引用的 Secret 名字与 namespace'],
            en: ['unable to get local issuer certificate', 'the Secret is missing or not a kubernetes.io/tls type', 'the Secret name and namespace on the Ingress'],
          },
        ],
      },
    },
  ],
  experiments: [
    {
      id: 'issuer',
      title: { zh: '建一个 ClusterIssuer', en: 'Create a ClusterIssuer' },
      goal: {
        zh: '告诉 cert-manager 去哪申请、用什么方式验证域名。',
        en: 'Tell cert-manager where to ask and how to prove you own the domain.',
      },
      commands: ['kubectl apply -f letsencrypt-issuer.yaml', 'kubectl get clusterissuer'],
      hint: {
        zh: 'ClusterIssuer 是集群级的（所有 namespace 都能用）；Issuer 只能在自己 namespace 用。',
        en: 'A ClusterIssuer is cluster-scoped and usable from every namespace; an Issuer only works in its own namespace.',
      },
      check: () => actedOn('tls', 'apply', 'ClusterIssuer', 'letsencrypt') && !!findIssuer('letsencrypt', 'ClusterIssuer', 'tenant-a'),
    },
    {
      id: 'issue',
      title: { zh: '申请证书', en: 'Request a certificate' },
      goal: {
        zh: '让 cert-manager 签发 shop.sim.k8slab.io 的证书，并写进 Secret shop-tls。',
        en: 'Have cert-manager issue a certificate for shop.sim.k8slab.io into the Secret shop-tls.',
      },
      commands: ['kubectl apply -f shop-cert.yaml', 'kubectl get certificate -n tenant-a', 'kubectl describe certificate shop-cert -n tenant-a'],
      hint: {
        zh: '状态会先 False（Issuing），几秒后变 True。然后用 kubectl get secret -n tenant-a 看到 kubernetes.io/tls 类型的 Secret。',
        en: 'READY starts False (Issuing) and flips to True a few seconds later. Then `kubectl get secret -n tenant-a` shows a kubernetes.io/tls Secret.',
      },
      check: () => {
        const cert = findCertificate('shop-cert', 'tenant-a')
        return actedOn('tls', 'apply', 'Certificate', 'shop-cert', 'tenant-a') && !!cert && cert.phase === 'Ready' && !!findTlsSecret('shop-tls', 'tenant-a')
      },
    },
    {
      id: 'https',
      title: { zh: '挂上 TLS，用 https 访问', en: 'Wire up TLS and call it over https' },
      goal: {
        zh: '给 Ingress 加上 tls 段，让 https://shop.sim.k8slab.io/shop 返回 200。',
        en: 'Add the tls block to the Ingress so https://shop.sim.k8slab.io/shop returns 200.',
      },
      commands: [
        'kubectl apply -f tenant-a-app.yaml',
        'kubectl apply -f tenant-a-ingress-tls.yaml',
        'kubectl exec deploy/tenant-a-web -n tenant-a -- curl https://shop.sim.k8slab.io/shop',
      ],
      hint: {
        zh: '如果还没建过 Ingress，先跑第一条。成功的响应里会写证书的到期日。',
        en: 'Run the first command if you have no Ingress yet. A successful response includes the certificate expiry date.',
      },
      check: () => observedShopTls('success'),
    },
    {
      id: 'wrong-host',
      title: { zh: '域名对不上：证书 Ready，浏览器照样拒绝', en: 'Wrong name: Ready certificate, rejected anyway' },
      goal: {
        zh: '把证书换成 www.sim.k8slab.io 覆盖同一个 Secret，再看 https 访问报什么错。',
        en: 'Replace the certificate with one for www.sim.k8slab.io in the same Secret and see what https does.',
      },
      commands: [
        'kubectl apply -f shop-cert-wrong-host.yaml',
        'kubectl describe certificate shop-cert -n tenant-a',
        'kubectl exec deploy/tenant-a-web -n tenant-a -- curl https://shop.sim.k8slab.io/shop',
      ],
      hint: {
        zh: '注意 certificate 依然是 Ready —— cert-manager 只管签发。错的是 dnsNames，只有真正握手时才会暴露。',
        en: 'The Certificate stays Ready — cert-manager only issues. The wrong part is dnsNames, and only a real handshake reveals it.',
      },
      check: () => observedShopTls('host-mismatch'),
    },
    {
      id: 'renew',
      title: { zh: '模拟快过期，看它自动续期', en: 'Simulate expiry and watch auto-renewal' },
      goal: {
        zh: '把证书挪到 5 天后到期，观察 cert-manager 自己续期并把 Secret 换掉。',
        en: 'Move the certificate to 5 days from expiry and watch cert-manager renew and replace the Secret.',
      },
      commands: [
        'kubectl apply -f shop-cert.yaml',
        'kubectl simulate certificate-expiry shop-cert -n tenant-a',
        'kubectl get certificate -n tenant-a',
      ],
      hint: {
        zh: '第一条把域名改回正确的；第二条是模拟器专用命令，把到期时间挪近；然后看 expires 变成 90d。',
        en: 'The first command fixes the name; the second is simulator-only and pulls expiry close; then watch expires go back to 90d.',
      },
      check: () => {
        const cert = findCertificate('shop-cert', 'tenant-a')
        return !!cert && cert.phase === 'Ready' && observed('tls', (entry) =>
          entry.kind === 'certificate-expiry' && entry.uid === cert.uid && cert.renewals > entry.renewals)
      },
    },
    {
      id: 'bad-issuer',
      title: { zh: 'issuer 写错了会怎样', en: 'What a wrong issuerRef looks like' },
      goal: {
        zh: '引用一个不存在的 ClusterIssuer，看到证书卡在 False 并给出原因。',
        en: 'Reference a ClusterIssuer that does not exist and see the certificate stuck on False with a reason.',
      },
      commands: ['kubectl apply -f shop-cert-bad-issuer.yaml', 'kubectl describe certificate shop-cert-broken -n tenant-a'],
      hint: {
        zh: 'describe 的 Message 会直接写 issuer not found —— 这是 cert-manager 最好用的一个字段。',
        en: 'describe prints "not found" in Message — the single most useful field cert-manager gives you.',
      },
      check: () => {
        const cert = findCertificate('shop-cert-broken', 'tenant-a')
        return actedOn('tls', 'apply', 'Certificate', 'shop-cert-broken', 'tenant-a') && !!cert && cert.phase === 'Failed' && !findIssuer(cert.issuerName, cert.issuerKind, cert.namespace)
      },
    },
  ],
  quiz: [
    {
      id: 'certificate-secret',
      experimentId: 'issue',
      type: 'choice',
      q: {
        zh: 'cert-manager 签发好的证书存在哪里？',
        en: 'Where does cert-manager store an issued certificate?',
      },
      options: [
        { zh: 'Ingress 对象里', en: 'Inside the Ingress object' },
        { zh: '一个 kubernetes.io/tls 类型的 Secret，Ingress 通过名字引用它', en: 'In a Secret of type kubernetes.io/tls that the Ingress references by name' },
        { zh: '节点上的 /etc/ssl 目录', en: 'In /etc/ssl on the node' },
      ],
      answer: 1,
      explain: {
        zh: '证书和私钥都放在 Secret（tls.crt / tls.key）里，和 Ingress 同一个 namespace。Ingress 只写 secretName，所以换证书不需要改 Ingress —— 这也是自动续期能无缝生效的原因。',
        en: 'Certificate and key live in a Secret (tls.crt / tls.key) in the same namespace as the Ingress. The Ingress only names the Secret, so swapping the certificate needs no Ingress change — which is why renewal is seamless.',
      },
    },
    {
      id: 'tls-failure-reasons',
      experimentId: 'wrong-host',
      type: 'multi',
      q: {
        zh: 'https 访问报错，下面哪些是常见原因？',
        en: 'Which of these commonly break https?',
      },
      options: [
        { zh: '证书里的域名和访问的域名不一致', en: 'The names on the certificate differ from the host you called' },
        { zh: '证书过期了（续期失败）', en: 'The certificate expired (a failed renewal)' },
        { zh: 'Ingress 引用的 Secret 名字写错或不存在', en: 'The Secret the Ingress references is missing or misnamed' },
        { zh: 'SLB 没有公网 IP', en: 'The SLB has no public IP' },
      ],
      answers: [0, 1, 2],
      explain: {
        zh: '前三项都是证书本身或引用的问题，浏览器会给出不同的 x509 错误。没有公网 IP 是连接层面的失败（连不上），和证书无关。',
        en: 'The first three are certificate or reference problems, each producing a distinct x509 error. No public IP is a connectivity failure — you never get far enough to see a certificate.',
      },
    },
    {
      id: 'certificate-issuance-order',
      experimentId: 'issue',
      type: 'order',
      q: {
        zh: '把 cert-manager 签发一张证书的过程按顺序排好。',
        en: 'Order what cert-manager does while issuing a certificate.',
      },
      items: [
        { zh: '读取 Certificate 对象，创建 CertificateRequest', en: 'Read the Certificate and create a CertificateRequest' },
        { zh: '向 ACME 服务器申请，完成 HTTP-01 挑战', en: 'Ask the ACME server and pass the HTTP-01 challenge' },
        { zh: '拿到签名好的证书', en: 'Receive the signed certificate' },
        { zh: '写进 Secret，Ingress 下一次握手就用它', en: 'Write it into the Secret that the Ingress picks up' },
      ],
      explain: {
        zh: '最脆弱的一步是 HTTP-01 挑战：ACME 服务器要能从公网访问你的 /.well-known/acme-challenge 路径。网络策略或 DNS 一变，续期就从这里开始失败。',
        en: 'The fragile step is the HTTP-01 challenge: the ACME server must reach /.well-known/acme-challenge from the internet. Change a policy or DNS and renewal fails right there.',
      },
    },
  ],
}
