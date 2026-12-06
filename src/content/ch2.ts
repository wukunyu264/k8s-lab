import { actedOn, cluster, findDeployment, observed, podsOfDeployment, rolloutState, runningOfDeployment } from '../sim/cluster'
import type { Chapter } from './types'

export const chapterDeployment: Chapter = {
  slug: 'deployment',
  index: 2,
  minutes: 20,
  title: { zh: 'Deployment：让服务自己站起来', en: 'Deployments: services that stand back up' },
  subtitle: {
    zh: '期望状态、副本数与自愈',
    en: 'Desired state, replicas and self-healing',
  },
  sections: [
    {
      id: 'desire',
      heading: { zh: '客户要的不是「一个 Pod」', en: 'Customers do not want "a Pod"' },
      body: {
        zh: [
          '上一章你亲手删掉了一个 Pod，它没有回来。这在生产里是不可接受的。',
          '客户的真实需求从来不是「给我一个 Pod」，而是「我的服务一直在线，最好别断」。',
          'Deployment 就是让你用一句话描述这个需求的工具：我要 3 个副本，一直要。',
        ],
        en: [
          'Last chapter you deleted a Pod by hand and nothing brought it back. Production does not tolerate that.',
          'What customers actually want is never "a Pod" — it is "my service stays online, ideally without blinking".',
          'A Deployment is how you state that requirement in one sentence: I want 3 replicas, always.',
        ],
      },
    },
    {
      id: 'declarative',
      heading: { zh: '声明式：说结果，不说步骤', en: 'Declarative: describe the result, not the steps' },
      body: {
        zh: [
          '命令式是「先跑这个、再跑那个」，一步错后面全乱。声明式是「最终要长这样」，中间怎么走由系统决定。',
          '这听起来抽象，但好处非常实际：你不需要写「如果挂了就重启」「如果节点没了就在别处补一个」。这些逻辑写在 Kubernetes 自己的控制循环里，你只负责说目标。',
          '顺带一提：kubectl apply 之所以叫 apply，就是因为它把一份 YAML「施加」到集群上，让集群朝这个状态收敛。',
        ],
        en: [
          'Imperative means "run this, then that" — one wrong step and the rest unravels. Declarative means "this is how it should end up", and the system figures out the path.',
          'That sounds abstract but pays off immediately: you never write "restart if it crashes" or "if the node dies, start it elsewhere". Those loops live inside Kubernetes; you only state the goal.',
          'Incidentally, this is why the command is called kubectl apply: it applies a YAML file to the cluster and lets the cluster converge towards it.',
        ],
      },
      analogy: {
        title: { zh: '点外卖 vs 雇一个管家', en: 'Ordering takeout vs hiring a housekeeper' },
        text: {
          zh: '命令式是点外卖：你要一步步说「打开 App、选店、下单、付款」。声明式是雇一个管家：「冰箱里永远要有三瓶牛奶」。管家会自己检查冰箱、自己去买、自己补货 —— 这就是控制循环。',
          en: 'Imperative is ordering takeout: open the app, pick a shop, order, pay. Declarative is hiring a housekeeper: "there should always be three bottles of milk in the fridge". The housekeeper checks, buys and restocks on their own — that is a control loop.',
        },
      },
    },
    {
      id: 'loop',
      heading: { zh: '控制循环：观察 → 比较 → 修正', en: 'The control loop: observe, compare, fix' },
      body: {
        zh: [
          'Deployment 的背后是一个每几秒跑一次的死循环：数一数现在有几个 Pod，和你要求的副本数比一比，少了就建，多了就删。',
          '真实集群里是 Deployment → ReplicaSet → Pod 三层；这个实验室简化成了两层，行为是一样的。',
          '下面的动画就是它一直在做的事。注意：它从不停下来，这也是为什么「删掉一个 Pod」这种操作根本伤不到服务。',
        ],
        en: [
          'Behind a Deployment is a loop running every few seconds: count the Pods, compare with the requested replica count, create when short, delete when long.',
          'Real clusters run three levels (Deployment → ReplicaSet → Pod); this lab simplifies it to two, with identical behaviour.',
          'The animation below is exactly what it does. Note that it never stops — which is why "delete a Pod" cannot hurt the service.',
        ],
      },
      anim: 'controlloop',
      tip: {
        zh: '所以「重启服务」在 K8s 里不是删 Pod。删 Pod 只是让控制器再建一个，你真正想要的多半是滚动更新。',
        en: 'Which is why "restart the service" is not "delete the Pod". Deleting just makes the controller build another one; what you usually want is a rolling update.',
      },
    },
    {
      id: 'healing',
      heading: { zh: '自愈不是魔法，是数数', en: 'Self-healing is arithmetic' },
      body: {
        zh: [
          '你删掉一个 Pod，控制器下一次循环数到只有 2 个，于是补一个。新 Pod 的名字和旧的不一样，因为它是真的新建的。',
          '如果你删掉正在干活的 Pod，任务会中断一下，然后在新 Pod 上重新开始。自愈保证的是「副本数量」，不保证「工作进度」—— 训练任务的断点续训得你自己做。',
          '这也解释了一个常见误解：删 Pod 并不「重启」它，而是杀一个长一个。',
        ],
        en: [
          'Delete a Pod and the next loop counts only 2, so it creates one. The new Pod has a different name, because it genuinely is a new Pod.',
          'If you delete a Pod that was doing work, the work stops and restarts on the new Pod. Self-healing guarantees the replica count, not the progress of your work — checkpointing a training job is on you.',
          'This also clears up a common myth: deleting a Pod does not "restart" it, it kills one and grows another.',
        ],
      },
    },
    {
      id: 'capacity',
      heading: { zh: '副本数不是许愿池', en: 'Replicas are not a wishing well' },
      body: {
        zh: [
          '副本数受物理资源限制。你要 12 个副本、每个 1 张卡，而池子里总共只有 16 张、还被别的租户占了一些 —— 就会有 Pod 一直 Pending。',
          'Pending 不是错误，是排队。控制器会一直重试调度，等哪个租户释放了卡，Pending 的 Pod 自己就起来了。',
          '这也是算力租赁业务里最实用的一条经验：先算清楚每台机器能装几个副本，再决定卖给客户多少、卖多贵。',
        ],
        en: [
          'Replica counts are bounded by physics. Ask for 12 replicas of one card each when the pool holds 16 and other tenants already took some, and some Pods will stay Pending.',
          'Pending is a queue, not an error. The controller keeps retrying, and when a tenant frees a card the Pending Pod starts on its own.',
          'This is the most practical lesson for a GPU rental business: work out how many replicas fit per machine before you decide what to sell and at what price.',
        ],
      },
    },
    {
      id: 'rolling',
      heading: { zh: '滚动更新：一次只换一个', en: 'Rolling update: replace one at a time' },
      body: {
        zh: [
          '改镜像版本时，你不是在「重启服务」，而是在告诉集群：把这 5 个旧 Pod，逐步换成 5 个新 Pod。',
          '默认策略是 RollingUpdate，参数是 maxSurge（最多允许多开几个）和 maxUnavailable（最少允许少几个）。默认 1 和 0 的意思是：先造一个新的，等它就绪，再删一个老的。',
          '所以整个过程服务不中断，代价是要多占一点资源，而且新旧版本会短暂共存 —— 如果你的 API 不向后兼容，这短暂共存就够出事故了。',
          '如果新版本起不来呢？滚动更新会卡住：老 Pod 继续服务，新 Pod 一直在 ImagePullBackOff。此时 kubectl rollout status 只会说「等待」，你要做的是回滚，而不是盯着日志熬到天亮。',
        ],
        en: [
          'Changing the image is not "restarting the service" — it tells the cluster: replace these 5 old Pods with 5 new ones, gradually.',
          'The default strategy is RollingUpdate with maxSurge and maxUnavailable. Defaults of 1 and 0 mean: create one extra Pod, wait until it is ready, then delete one old Pod.',
          'So the service never goes down. You pay with a little extra capacity, and with old and new versions briefly coexisting — which is deadly if your API is not backwards compatible.',
          'And if the new version cannot start? The rollout stalls: old Pods keep serving while new ones sit in ImagePullBackOff. kubectl rollout status only says "waiting" — the right move is a rollback, not an all-nighter reading logs.',
        ],
      },
      code: {
        title: { zh: '看这一次发布走到哪一步了', en: 'Watch where a rollout stands' },
        yaml: `kubectl rollout status deploy/tenant-a-web -n tenant-a
kubectl rollout history deploy/tenant-a-web -n tenant-a`,
        caption: {
          zh: '在画布上：旧 Pod 的版本角标是黄色，新 Pod 是青色。你会看到黄的逐个消失。',
          en: 'In the canvas, old Pods carry an amber revision badge and new ones teal. You can watch the amber ones disappear one by one.',
        },
      },
      tip: {
        zh: '滚动更新的前提是「新副本能起来」。起不来的话，控制器就停在原地 —— 这既是保护（服务没断），也是陷阱（你以为发布成功了）。',
        en: 'A rolling update depends on new replicas actually starting. If they do not, the controller simply waits — which protects you (no downtime) and traps you (you might think the release succeeded).',
      },
    },
    {
      id: 'rollback',
      heading: { zh: '回滚：把上一次的模板拿回来', en: 'Rollback: bring the previous template back' },
      body: {
        zh: [
          '每次改动 Pod 模板（镜像、资源、标签……）都会生成一个新的 revision，历史保留在 Deployment 里，默认留 10 个。',
          'kubectl rollout history 能看到每一版是什么镜像、因为什么被改；kubectl rollout undo 把上一版的模板恢复成一个新的 revision，再走一遍滚动更新。',
          '注意它回滚的是「模板」，不是「状态」：训练任务的进度不会跟着回来。这句话在算力租赁业务里尤其值钱 —— 你的客户会以为回滚等于时间倒流。',
          '想回到更早的版本用 kubectl rollout undo deploy/xxx --to-revision=1。',
        ],
        en: [
          'Every change to the Pod template (image, resources, labels…) creates a new revision, kept in the Deployment history — 10 by default.',
          'kubectl rollout history shows what each revision was and why it changed; kubectl rollout undo restores the previous template as a new revision and runs the rolling update again.',
          'Note that it rolls back the template, not the state: a training job does not rewind. That sentence is worth money in a rental business — customers assume rollback means time travel.',
          'To go further back: kubectl rollout undo deploy/xxx --to-revision=1.',
        ],
      },
      tip: {
        zh: '回滚比「重新 apply 一个旧 YAML」更可靠：它复用的是集群里记录的模板，不会因为你本地文件改过而走样。',
        en: 'A rollback is more reliable than re-applying an old YAML: it reuses the template recorded in the cluster, so it cannot drift from what you think you deployed.',
      },
    },
    {
      id: 'next',
      heading: { zh: '下一章：这些 Pod 怎么被访问？', en: 'Next: how do people reach these Pods?' },
      body: {
        zh: [
          '现在你有 3 个 Pod 在跑，每个都有自己的 IP。客户该连哪一个？Pod 重建后 IP 还会变。',
          '答案是 Service：一个稳定的虚拟 IP 和域名，后面挂着一组会变化的 Pod。再往外是 Ingress 和 SLB，把域名接到集群入口上。',
          '那是第 3 章和第 7 章的内容。先把这一章的实验做完。',
        ],
        en: [
          'You now have 3 Pods running, each with its own IP. Which one does the customer connect to? And those IPs change whenever a Pod is recreated.',
          'The answer is a Service: a stable virtual IP and name in front of a changing set of Pods. Further out sit Ingress and load balancers, wiring a domain to the cluster edge.',
          'That is chapters 3 and 7. Finish the experiments here first.',
        ],
      },
    },
  ],
  experiments: [
    {
      id: 'web-deployment',
      title: { zh: '入门 · 保持两个 Web 副本', en: 'Start here · Maintain two web replicas' },
      goal: { zh: '用 Deployment 管理 web-demo，等两个副本都运行。', en: 'Manage web-demo with a Deployment and wait for both replicas to run.' },
      commands: ['kubectl apply -f web-demo-deploy.yaml', 'kubectl get deployments'],
      hint: { zh: '检查 web-demo 的 READY 列是否变成 2/2。', en: 'Check whether READY reaches 2/2 for web-demo.' },
      check: () => {
        const deployment = findDeployment('web-demo', 'default')
        return actedOn('deployment', 'apply', 'Deployment', 'web-demo') && !!deployment && deployment.replicas === 2 && runningOfDeployment(deployment).length === 2
      },
    },
    {
      id: 'apply-deploy',
      title: { zh: '用 Deployment 要 3 个副本', en: 'Ask for 3 replicas with a Deployment' },
      goal: {
        zh: '让 tenant-a-web 有 3 个 Running 的 Pod，各占 1 张卡。',
        en: 'Get tenant-a-web to 3 Running Pods, each holding 1 card.',
      },
      commands: ['kubectl apply -f tenant-a-deployment.yaml'],
      hint: {
        zh: 'apply 之后用 kubectl get pods -n tenant-a -o wide 看它们落在哪台机器、占了几号卡。',
        en: 'After apply, run kubectl get pods -n tenant-a -o wide to see which node and which card each Pod took.',
      },
      check: () => {
        const d = findDeployment('tenant-a-web', 'tenant-a')
        return actedOn('deployment', 'apply', 'Deployment', 'tenant-a-web', 'tenant-a') && !!d && d.replicas === 3 && runningOfDeployment(d).length === 3
      },
    },
    {
      id: 'self-heal',
      title: { zh: '删掉一个，看它自己长回来', en: 'Delete one and watch it grow back' },
      goal: {
        zh: '删掉任意一个 tenant-a-web 的 Pod，确认副本数回到 3。',
        en: 'Delete any tenant-a-web Pod and confirm the count returns to 3.',
      },
      commands: ['kubectl get pods -n tenant-a'],
      hint: {
        zh: '先把 get pods 输出里的某个名字复制过来：kubectl delete pod <名字> -n tenant-a，然后等两三秒再看。',
        en: 'Copy one of the names from get pods: kubectl delete pod <name> -n tenant-a, then wait two seconds and look again.',
      },
      check: () => {
        const d = findDeployment('tenant-a-web', 'tenant-a')
        return (
          !!d &&
          observed('deployment', (entry) => entry.kind === 'pod-deletion' &&
            entry.namespace === d.namespace && entry.owner === d.name) &&
          d.replicas === 3 &&
          runningOfDeployment(d).length === 3 &&
          podsOfDeployment(d).length === 3
        )
      },
    },
    {
      id: 'scale-up',
      title: { zh: '扩容到 5 个副本', en: 'Scale out to 5 replicas' },
      goal: {
        zh: '一条命令把副本数改成 5，并看到 5 个 Pod 都 Running。',
        en: 'Change the replica count to 5 with one command and see 5 Running Pods.',
      },
      commands: ['kubectl scale deploy tenant-a-web --replicas=5 -n tenant-a'],
      hint: {
        zh: '注意别打错：是 deploy（Deployment），不是 pod。副本数变化后等两秒。',
        en: 'Mind the resource type: deploy (Deployment), not pod. Give it two seconds after the count changes.',
      },
      check: () => {
        const d = findDeployment('tenant-a-web', 'tenant-a')
        return actedOn('deployment', 'scale', 'Deployment', 'tenant-a-web', 'tenant-a', 5) && !!d && d.replicas === 5 && runningOfDeployment(d).length === 5
      },
    },
    {
      id: 'second-tenant',
      title: { zh: '把第二个租户也拉起来', en: 'Bring up a second tenant' },
      goal: {
        zh: '让 tenant-b 的 2 个副本跑起来，每个占 2 张卡 —— 观察卡池怎么被瓜分。',
        en: 'Get tenant B\'s 2 replicas running with 2 cards each and watch the pool being carved up.',
      },
      commands: ['kubectl apply -f tenant-b-deployment.yaml'],
      hint: {
        zh: '注意观察两个租户的卡是不是分在同一台机器上：控制器的目标是把卡池用平均，而不是塞满一台。',
        en: 'Watch whether the two tenants land on the same machine: the scheduler spreads work across the pool rather than packing one node.',
      },
      check: () => {
        const d = findDeployment('tenant-b-web', 'tenant-b')
        return actedOn('deployment', 'apply', 'Deployment', 'tenant-b-web', 'tenant-b') && !!d && runningOfDeployment(d).length === 2
      },
    },
    {
      id: 'rolling-update',
      title: { zh: '滚动更新到 2.0', en: 'Roll the image to 2.0' },
      goal: {
        zh: '把镜像换成 2.0，观察旧 Pod 一个个被替换，而可用副本一直是 5 个。',
        en: 'Swap the image to 2.0 and watch old Pods get replaced one by one while 5 replicas stay available.',
      },
      commands: ['kubectl apply -f tenant-a-web-v2.yaml', 'kubectl rollout status deploy/tenant-a-web -n tenant-a'],
      hint: {
        zh: '先「等待」十几秒，然后变成 successfully rolled out。画布上黄色角标（旧版本）会逐个消失。',
        en: 'It says "waiting" for a few seconds, then successfully rolled out. Amber badges (old revision) vanish one by one in the canvas.',
      },
      check: () => {
        const d = findDeployment('tenant-a-web', 'tenant-a')
        if (!d || d.history.length < 2 || d.image !== 'registry.local/pytorch-serve:2.0') return false
        if (!actedOn('deployment', 'apply', 'Deployment', d.name, d.namespace, d.image) &&
            !actedOn('deployment', 'image', 'Deployment', d.name, d.namespace, d.image)) return false
        const state = rolloutState(d)
        return state.complete && state.updated === state.desired
      },
    },
    {
      id: 'rollback',
      title: { zh: '发布失败，然后回滚', en: 'A failed release, then roll back' },
      goal: {
        zh: '让新版本镜像拉不下来，看到滚动更新卡住（老版本仍在服务），再用 rollout undo 恢复。',
        en: 'Make the new image unpullable, see the rollout stall while old Pods keep serving, then recover with rollout undo.',
      },
      commands: [
        'kubectl apply -f tenant-a-web-broken.yaml',
        'kubectl rollout status deploy/tenant-a-web -n tenant-a',
        'kubectl rollout undo deploy/tenant-a-web -n tenant-a',
      ],
      hint: {
        zh: '卡住时 kubectl get pods -n tenant-a 里有一个 ImagePullBackOff —— 它就是不肯消失的新版本。回滚后它会变成一个正常 Pod。',
        en: 'While stalled there is one ImagePullBackOff pod in kubectl get pods -n tenant-a — the new version that refuses to start. After the undo it becomes a healthy Pod.',
      },
      check: () => {
        const d = findDeployment('tenant-a-web', 'tenant-a')
        if (!d || !observed('deployment', (entry) => entry.kind === 'rollout-undo' &&
          entry.name === d.name && entry.namespace === d.namespace &&
          entry.createdAt === d.createdAt && entry.revision === d.revision)) return false
        if (d.image.includes('3.0')) return false
        return rolloutState(d).complete
      },
    },
    {
      id: 'over-capacity',
      title: { zh: '要 20 个副本，撞上容量上限', en: 'Ask for 20 and hit the capacity ceiling' },
      goal: {
        zh: '池子里总共只有 16 张卡，把副本数加到 20，观察多出来的 Pod 停在 Pending。',
        en: 'The pool holds only 16 cards. Raise replicas to 20 and watch the extras sit in Pending.',
      },
      commands: ['kubectl scale deploy tenant-a-web --replicas=20 -n tenant-a'],
      hint: {
        zh: '用 kubectl get pods -n tenant-a 找到 Pending 的 Pod，再 describe 一个，看它说的原因是 Insufficient nvidia.com/gpu。',
        en: 'Run kubectl get pods -n tenant-a to find the Pending Pods, then describe one and read Insufficient nvidia.com/gpu.',
      },
      check: () => {
        const d = findDeployment('tenant-a-web', 'tenant-a')
        if (!d || d.replicas < 20 || !actedOn('deployment', 'scale', 'Deployment', d.name, d.namespace, d.replicas)) return false
        return podsOfDeployment(d).some((p) => p.phase === 'Pending')
      },
    },
    {
      id: 'delete-deploy',
      title: { zh: '删掉 Deployment，一切归零', en: 'Delete the Deployment and take it all down' },
      goal: {
        zh: '删除 tenant-a-web，确认它的所有 Pod 一起被清理。',
        en: 'Delete tenant-a-web and confirm all of its Pods are cleaned up with it.',
      },
      commands: ['kubectl delete deploy tenant-a-web -n tenant-a'],
      hint: {
        zh: '这是升级和下线服务的标准方式 —— 不是一个个删 Pod。',
        en: 'This is how you take a service down — not by deleting Pods one by one.',
      },
      check: () => {
        const d = findDeployment('tenant-a-web', 'tenant-a')
        const leftovers = cluster.pods.some((p) => p.owner === 'tenant-a-web' && p.namespace === 'tenant-a')
        return !d && !leftovers && observed('deployment', (entry) => entry.kind === 'deployment-deletion' &&
          entry.name === 'tenant-a-web' && entry.namespace === 'tenant-a')
      },
    },
  ],
  quiz: [
    {
      id: 'replica-recovery',
      experimentId: 'self-heal',
      type: 'choice',
      q: {
        zh: 'Deployment 的 replicas 是 4。你手动删掉其中一个 Pod，10 秒后集群里是什么状态？',
        en: 'A Deployment has replicas: 4. You delete one Pod by hand. What does the cluster look like 10 seconds later?',
      },
      options: [
        { zh: '3 个 Pod，而且一直少一个', en: '3 Pods, permanently one short' },
        {
          zh: '4 个 Pod，其中一个名字是新的',
          en: '4 Pods, one of them with a new name',
        },
        { zh: '4 个 Pod，被删的那个原地复活', en: '4 Pods, the deleted one comes back in place' },
      ],
      answer: 1,
      explain: {
        zh: '控制器发现 3 < 4，创建了一个新 Pod，所以名字变了。Pod 不会被「复活」，只会被替换 —— 这就是为什么有状态的工作要做断点续训。',
        en: 'The controller sees 3 < 4 and creates a new Pod, hence the new name. Pods are replaced, never resurrected — which is why stateful work needs checkpointing.',
      },
    },
    {
      id: 'replica-capacity',
      experimentId: 'over-capacity',
      type: 'choice',
      q: {
        zh: '副本数设成 20，每个要 1 张卡，而整个卡池只有 16 张。最终会发生什么？',
        en: 'Set replicas to 20 with 1 card each, while the whole pool holds only 16 cards. What happens?',
      },
      options: [
        {
          zh: 'Deployment 创建失败，一条命令都不生效',
          en: 'The Deployment fails and nothing is created',
        },
        {
          zh: '装得下的 Pod 会 Running，剩下的停在 Pending 等资源',
          en: 'Whatever fits goes Running; the rest wait in Pending',
        },
        { zh: 'K8s 自动把每张卡切成两半用', en: 'Kubernetes splits each card in half' },
      ],
      answer: 1,
      explain: {
        zh: 'Deployment 不负责判断资源够不够，它只负责「凑数量」。凑不出来的就停在 Pending，等卡池空出来再起来。',
        en: 'A Deployment does not judge capacity; it only reconciles counts. Anything that does not fit waits in Pending until the pool frees up.',
      },
    },
  ],
}
