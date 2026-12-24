---
title: SR-IOV 在 Kubernetes 上的部署与排障
description: 用 sriov-network-operator 与 Multus 把 SR-IOV 虚拟功能分配给 Pod，包括开工检查、安装、验证和排障顺序。
stage: budding
appliesTo: "上游 Kubernetes 1.30+ / sriov-network-operator v1.7.0（chart 版本未固定，见步骤 2）/ Multus v4.3.2 / 裸金属，netdevice 为主"
verified: false
verifiedAt: 2026-04-12
risk: high
minutes: 60
---

做什么：在裸金属上游 Kubernetes 上，让 SR-IOV（Single Root I/O Virtualization）网卡的虚拟功能（Virtual Function，VF）经 Multus 分配给 Pod。
何时不该做：OpenShift、OVS 硬件卸载、RDMA、vDPA 不在范围内；节点不允许排水或重启时不要做。
本文未经实机验证，基于 operator v1.7.0、Multus v4.3.2 的官方文档与源码编写。

## 前置条件

**变量**：`<节点名>` 为目标节点；`<PF名>` 为 PF（Physical Function，物理功能）网卡名（如 `ens1f0`）；`<BDF>` 为该 PF 的 PCI 地址（Bus:Device.Function，如 `0000:18:00.0`）；`<resourceName>` 本文取 `intelnics`。

**要求**：

- Kubernetes 1.30+；裸金属节点。
- Multus 未部署时先做步骤 1；这里不要求已装。
- 网卡在 operator 支持列表内（Intel E810 系列示例 `8086:1591`，依据 operator `doc/supported-hardware.md`；实际型号以节点上 `lspci -nn` 的 `vendor:device` 为准，不要照抄本文示例）。
- BIOS 开启 SR-IOV 与 VT-d（菜单项名称因服务器厂商而异，常见为 SR-IOV Global Enable 与 Intel VT-d / AMD IOMMU）。
- 内核 IOMMU（Input/Output Memory Management Unit）：`deviceType: netdevice` 不要求启用，前置检查里跳过下面第 4、5 项；仅 `vfio-pci` 路线需要，常用 `intel_iommu=on iommu=pt`（只开 `intel_iommu=on` 时 DMA 仍经翻译，`iommu=pt` 才跳过翻译，边界与整组隔离见 [IOMMU 与 VFIO](/explain/infra/iommu-and-vfio/)）。

**选节点方式**（二选一，步骤 3 使用）：用 NFD（Node Feature Discovery）标签选择一类节点（需先部署 NFD，见下），或用 `kubernetes.io/hostname` 指定单个节点（无需 NFD，适合首次试验）。

**网卡 ID**：在节点执行 `lspci -nn | grep -i ethernet`，方括号内 `[8086:xxxx]` 即 `vendor:device`。该值须与步骤 3 的 `nicSelector` 一致；若 ID 不在支持列表内，停止。

**NFD（仅节点标签方式需要）**：`feature.node.kubernetes.io/network-sriov.capable` 不由 operator 生成，它来自 NFD 的 NodeFeatureRule 样例（规则名 `nfd-builtin-network-features`，`sriov_totalvfs > 0` 时置为 `"true"`）。NFD 部署与内置规则加载参阅 [节点标签从哪来：NFD](/explain/infra/node-feature-discovery/) 与 NFD 官方内置规则说明；`kubectl get nodes -L feature.node.kubernetes.io/network-sriov.capable` 应对目标节点显示 `true`。

**只读检查**（第 1–5 项在每台候选节点执行，其中第 4、5 项仅 `vfio-pci` 路线需要；第 6 项在管理机执行）

1. `cat /sys/class/net/<PF名>/device/sriov_totalvfs`
   期望：一个数字。文件不存在则网卡或驱动不支持 SR-IOV，停止。
2. `cat /sys/class/net/<PF名>/device/sriov_numvfs`；`ls /sys/class/net/<PF名>/device/virtfn*`
   期望：启用前通常为 0；有 N 个 VF 时有 N 个 `virtfn` 链接。
3. `lspci -vv | grep -A 10 "Virtual Function"`
   期望：出现 `Single Root I/O Virtualization (SR-IOV)` 能力段及 `Total VFs` 字样。
4. **仅 `vfio-pci` 路线**：`dmesg | grep -i iommu`
   期望：出现 IOMMU 初始化日志（如 Intel 平台的 `DMAR: IOMMU enabled` 或 AMD 平台的 `AMD-Vi`）。无输出则先查 BIOS 与内核参数。
5. **仅 `vfio-pci` 路线**：`readlink /sys/bus/pci/devices/<BDF>/iommu_group`
   期望：形如 `../../../../kernel/iommu_groups/<N>`。报错表示 IOMMU 未生效。**`netdevice` 路线上这一项报错不是失败**，不必改 BIOS。菜单项名称因服务器厂商而异，常见为 SR-IOV Global Enable 与 Intel VT-d / AMD IOMMU。
6. 在管理机执行（不在节点上）：`kubectl version`、`kubectl get nodes`
   期望：服务端 1.30 以上；候选节点 `Ready`。

**全景**（箭头表示“之后发生”，不是函数调用；NAD 即 NetworkAttachmentDefinition，Multus 使用的网卡定义对象；CNI 即 Container Network Interface）

<figure class="atlas-figure">
  <img src="/diagrams/infra/sriov-workflow.svg" alt="SR-IOV 部署全景：SriovNetworkNodePolicy 驱动 config daemon 创建 VF 并由 device plugin 上报 allocatable，SriovNetwork 渲染出 NAD，Pod 调度分配后由 Multus 调用 sriov CNI 将 VF 移入容器" />
  <figcaption>图 1　两条声明路径在 Pod 创建时汇合：扩展资源决定调度与 PCI 地址分配，NAD 决定 Multus 调用 sriov CNI 挂入网口。</figcaption>
</figure>

读法一：你只手工创建 policy 与 network，其余由各组件依次完成。
读法二：调度要求扩展资源已进入 allocatable，挂载要求 NAD 已存在。

**风险：排水与重启。** operator v1.7.0 默认对命中节点执行全节点 cordon + drain（驱逐常规工作负载 Pod，跳过 DaemonSet 与 mirror Pod），并在内核参数或驱动变更需要时重启节点。请先在非生产节点走一遍。

## 步骤

### 1. 安装 Multus

目的：让 Pod 挂附加网卡。下方 URL 已固定到 `v4.3.2` tag，升级时同步替换 URL 中的版本号。

```bash
kubectl apply -f https://raw.githubusercontent.com/k8snetworkplumbingwg/multus-cni/v4.3.2/deployments/multus-daemonset-thick.yml
```

预期：每节点一个 multus Pod `Running`，可用 `kubectl get pods -n kube-system -l app=multus -o wide` 查看（thick 变体；DaemonSet 名 `kube-multus-ds`，namespace `kube-system`，label `app=multus`，见 `multus-daemonset-thick.yml` v4.3.2 第 138–142 行）。
失败先查：`kubectl describe pod -n kube-system <multus Pod 名>`。

### 2. 安装 operator（Helm）

目的：部署 operator。

```bash
kubectl create namespace sriov-network-operator
kubectl label ns sriov-network-operator pod-security.kubernetes.io/enforce=privileged
helm install -n sriov-network-operator --set sriovOperatorConfig.deploy=true sriov-network-operator oci://ghcr.io/k8snetworkplumbingwg/sriov-network-operator-chart
```

标签须早于 Pod 创建；`deploy=true` 不可省略。上述命令未固定 chart 版本，拉的是最新 chart，装出来的 operator 未必是 v1.7.0；需要复现时先查与 v1.7.0 对应的 chart 版本，在 `helm install` 中加 `--version <chart 版本>`。Helm 对 chart 的 `kubeVersion` 有硬校验（chart 声明 `>= 1.24.0`，上游支持下限为 1.30+）。
预期：`kubectl get pods -n sriov-network-operator` 全部 `Running`；`kubectl get ds -n sriov-network-operator` 里有 `sriov-network-config-daemon`（名称以实际输出为准），`DESIRED` 等于 `READY`。
失败先查：namespace 事件。

### 3. 声明 SriovNetworkNodePolicy

目的：让选中节点切出 VF。

先确认 apply 的影响面（按所选方式二选一）：

方式 A：列出将被命中的全部节点，数量须符合预期。

```bash
kubectl get nodes -l feature.node.kubernetes.io/network-sriov.capable=true
```

方式 B：列出目标节点上的 Pod，确认哪些可以被驱逐。

```bash
kubectl get pods -A -o wide --field-selector spec.nodeName=<节点名>
```

将下方清单保存为 `policy-1.yaml`：

```yaml
apiVersion: sriovnetwork.openshift.io/v1
kind: SriovNetworkNodePolicy
metadata:
  name: policy-1
  namespace: sriov-network-operator
spec:
  nodeSelector:
    # 方式 A（需先部署 NFD，见前置条件）：命中所有带该标签的节点
    feature.node.kubernetes.io/network-sriov.capable: "true"
    # 方式 B（单节点，首次试验用）：删除上一行，改用下面这行，值为目标节点名
    # kubernetes.io/hostname: <节点名>
  resourceName: intelnics        # 不能含连字符；Pod 请求名为 <resourcePrefix>/intelnics
  numVfs: 2                      # 不得超过 sriov_totalvfs
  nicSelector:
    pfNames: ["<PF名>"]          # 必填：用 PF 网卡名唯一定位网卡（复数字段）
  deviceType: netdevice
```

- `nicSelector` 字段用途：`pfNames` 决定选中哪块 PF，是定位网卡的主要字段；如需按型号二次校验，可按需补充可选字段 `vendor` 与 `deviceID`（以节点上 `lspci -nn` 的输出为准，填错会导致选不到网卡）。
- `pfNames` 用复数。`resourceName` 与步骤 6 的 `SriovNetwork.spec.resourceName`、Pod 请求名必须一致。
- 方式 A 未部署 NFD 时选不到节点，表现为 policy 已创建但节点无 VF。

> **破坏性操作：** operator v1.7.0 默认对命中节点执行全节点 cordon + drain（驱逐常规工作负载 Pod，跳过 DaemonSet 与 mirror Pod），需要时还会重启节点。首次只用方式 B 指定一台非生产节点，确认无误后再扩大范围。耗时取决于服务器固件自检与是否触发重启，按分钟计；drain 阻塞排障见文末已知议题。

```bash
kubectl apply -f policy-1.yaml
```

预期：`sriovnetworknodepolicy.sriovnetwork.openshift.io/policy-1 created`（或 `configured`）。
失败先查：policy 的 YAML 字段是否被剪除。

### 4. 观察 SriovNetworkNodeState

目的：确认配置已应用。三条命令依次用于列出全部节点状态（对象名等于节点名）、查看目标节点 YAML 详情、观察状态变化（`Ctrl+C` 退出）。

```bash
kubectl get sriovnetworknodestates -n sriov-network-operator
kubectl get sriovnetworknodestate -n sriov-network-operator <节点名> -o yaml
kubectl get sriovnetworknodestate -n sriov-network-operator <节点名> -w
```

预期：`status.syncStatus: Succeeded`。配置期间会经过 `InProgress`，耗时取决于服务器固件自检与是否触发重启，按分钟计；drain controller 行为受限于文末列出的上游已知议题。

`InProgress` 或 `Failed` 时的处理顺序：

1. 看 `status.lastSyncError` 与事件：`kubectl get events -n sriov-network-operator --sort-by='.lastTimestamp'`。
2. 按目标节点定位并查看 config daemon 日志：先执行 `kubectl get pods -n sriov-network-operator -l app=sriov-network-config-daemon --field-selector spec.nodeName=<节点名>` 取得 Pod 名，再执行 `kubectl logs -n sriov-network-operator <config-daemon Pod 名>`。
3. **`InProgress` 且含 drain 超时**：查阻塞排水的 Pod（PDB、长终止 Pod）：`kubectl get pdb -A`。先解除阻塞后等待；若长期不变，记录现象并转 issue #306（个案，不给通用修复）。
4. **`Failed` 且为 `RebootLimitReached`**（同一 generation 内重启超过 5 次）：**不要反复 apply policy**。修复驱动或内核参数根因后，修改 policy 的 `spec` 字段触发新的 `metadata.generation` 即可重置重启计数（见设计文档 node-reboot-loop-limit）。

### 5. 确认 allocatable

目的：确认 scheduler 能看到 VF。

```bash
kubectl get node <节点名> -o jsonpath='{.status.allocatable}'
```

预期：`<resourcePrefix>/intelnics`（默认前缀 `openshift.io`）数量等于 `numVfs`。
失败先查：步骤 4。

### 6. 声明 SriovNetwork，确认 NAD 生成

目的：让 operator 渲染 NAD。

本文统一使用以下取值（替换时保持一致）：测试 namespace `sriov-test`；NAD 名 `sriov-net`；资源名 `intelnics`。

```bash
kubectl create namespace sriov-test
```

将下方清单保存为 `sriov-net.yaml`：

```yaml
apiVersion: sriovnetwork.openshift.io/v1
kind: SriovNetwork
metadata:
  name: sriov-net
  namespace: sriov-network-operator   # 放 operator 命名空间；networkNamespace 指向其他 ns 时必须如此
spec:
  resourceName: intelnics             # 与 policy 一致
  networkNamespace: sriov-test        # NAD 生成到此 ns；省略则生成到 sriov-network-operator
  vlan: 0
  ipam: '{"type": "host-local", "subnet": "192.168.100.0/24"}'   # 示例值，按网卡所在二层网段替换为现场可用子网
```

应用清单并确认 NAD 已生成：

```bash
kubectl apply -f sriov-net.yaml
kubectl get net-attach-def -n sriov-test
```

预期：`apply` 输出 `sriovnetwork.sriovnetwork.openshift.io/sriov-net created`；`get net-attach-def` 含 `sriov-net`。namespace 由 `networkNamespace` 决定，所以 NAD 不在 `sriov-network-operator` 中是正常的（若省略该字段则在此处查询）。失败先查：`networkNamespace` 是否与 Pod 所在 ns 一致、`resourceName` 是否与 policy 一致。

### 7. 起测试 Pod A/B

目的：注解引用 NAD，扩展资源占用 VF。资源名为 `openshift.io/intelnics`（`<resourcePrefix>` 取 Helm chart 默认 `openshift.io`；以步骤 5 的 allocatable 实际名为准）。

两个 Pod 写在同一个文件中，直接用 heredoc 生成后 apply；注解 `k8s.v1.cni.cncf.io/networks` 同 ns 直接写 NAD 名，跨 ns 写 `<namespace>/<nad>`。示例使用长期维护的 `alpine:3.20`（内置 `ip` 与 `ping`）。

```bash
cat > sriov-pods.yaml <<'EOF'
apiVersion: v1
kind: Pod
metadata:
  name: sample-pod-a
  namespace: sriov-test
  annotations:
    k8s.v1.cni.cncf.io/networks: sriov-net
spec:
  containers:
  - name: app
    image: alpine:3.20
    command: ["sleep", "3600"]
    resources:
      requests: {openshift.io/intelnics: "1"}
      limits:   {openshift.io/intelnics: "1"}
---
apiVersion: v1
kind: Pod
metadata:
  name: sample-pod-b
  namespace: sriov-test
  annotations:
    k8s.v1.cni.cncf.io/networks: sriov-net
spec:
  containers:
  - name: app
    image: alpine:3.20
    command: ["sleep", "3600"]
    resources:
      requests: {openshift.io/intelnics: "1"}
      limits:   {openshift.io/intelnics: "1"}
EOF
kubectl apply -f sriov-pods.yaml
kubectl get pods -n sriov-test -o wide
```

期望：两 Pod 状态为 `Running`，READY 为 `1/1`。

失败先查：
- **Pending**：事件 `Insufficient <resource>` → 查 allocatable。
- **ContainerCreating**：`NoNetworkFound` → 注解名或 namespace 错，用 `kubectl get net-attach-def -A` 核对 NAD 实际所在 ns，跨 ns 时写 `<namespace>/<nad>`；`LoadConf(): VF pci addr is required` → resourceName 不一致，核对 policy、NAD 注解与 Pod 请求三者。

### 8.（可选）手工 sysfs 创建 VF，仅理解和排错

目的：理解 operator 的写入动作。**非安装步骤，仅测试节点。**

```bash
echo <N> > /sys/class/net/<PF名>/device/sriov_numvfs
cat /sys/class/net/<PF名>/device/sriov_numvfs
```

启用前 `numvfs` 须为 0，N ≤ `sriov_totalvfs`。**风险：** operator 可能改回（未验证）；`sysfs` 中的 `sriov_numvfs` 不跨重启持久化，节点重启后归零（除非由 operator daemon 重新写入）。

预期：`cat` 读数为 `<N>`。实验结束后若要清零回收 VF，单独执行 `echo 0 > /sys/class/net/<PF名>/device/sriov_numvfs`。

### 9.（可选）vfio-pci、hugepages、NUMA

- **vfio-pci**：policy 设 `deviceType: vfio-pci`，`modprobe vfio-pci` 后 `lsmod | grep vfio` 有输出。https://docs.kernel.org/driver-api/vfio.html
- **hugepages**：节点须预分配；资源名 `hugepages-<size>`，requests 等于 limits。https://kubernetes.io/docs/tasks/manage-hugepages/scheduling-hugepages/
- **NUMA**：`excludeTopology` 默认 `false`；kubelet `--topology-manager-policy` 选策略。https://kubernetes.io/docs/tasks/administer-cluster/topology-manager/

## 验证

逐条核对终点状态。每条给出命令和期望输出特征。

1. Pod Running 且挂多网卡：
   `kubectl get pods -n sriov-test -o wide`，期望 `sample-pod-a`、`sample-pod-b` 为 `Running`，`NODE` 列为目标节点。再查 Multus 回填的结果（这个注解由 Multus 写，不是你自己填的）：`kubectl get pod sample-pod-a -n sriov-test -o jsonpath='{.metadata.annotations.k8s\.v1\.cni\.cncf\.io/network-status}'`，期望含 `sriov-net`、接口名 `net1`、分配到的 IP，`device-info` 里带 VF 的 PCI 地址。
2. Pod 内接口：`kubectl exec -n sriov-test -it sample-pod-a -- ip addr show`，期望除 `lo`、`eth0` 外出现一块新网卡（上游示例为 `net1`），带 IPAM 网段内地址。
3. 节点 allocatable：`kubectl get node <节点名> -o jsonpath='{.status.allocatable}'`，期望输出里出现 `openshift.io/intelnics: 2`（前缀以实际输出为准）。
4. NAD 存在：`kubectl get networkattachmentdefinition -n sriov-test`，期望出现 `sriov-net`。
5. NodeState Succeeded：`kubectl get sriovnetworknodestate <节点名> -n sriov-network-operator -o jsonpath='{.status.syncStatus}'`，期望输出 `Succeeded`。
6. 数据面（前五条都绿也只证明控制面；这一条才证明 VF 真的通流量）：
   `kubectl exec -n sriov-test sample-pod-b -- ip -o -4 addr show net1` 取 B 的地址，再 `kubectl exec -n sriov-test sample-pod-a -- ping -c 3 <上一步取到的地址>`，期望 3 个包都有回包。
   前提是两个 Pod 在同一节点、同一 PF 下的两个 VF；跨节点时结果取决于交换机配置，不能拿它当失败判据。不通时先查 NAD 的 `vlan` 与端口配置。

## 回滚

倒序执行。每个动作后用括号内方法验证。

1. 删除测试 Pod：`kubectl delete pod sample-pod-a sample-pod-b -n sriov-test`。验证：`kubectl get pods -n sriov-test` 不再列出它们。
2. 删除 SriovNetwork：`kubectl delete sriovnetwork sriov-net -n sriov-network-operator`。验证：`kubectl get networkattachmentdefinition -n sriov-test` 不再列出 `sriov-net`。测试 namespace 可用 `kubectl delete namespace sriov-test` 一并删除。
3. **破坏性：**删除 policy 与 apply 一样会触发全节点 cordon + drain（必要时重启，见步骤 3 的提示），先确认节点上的 Pod 可以驱逐。执行 `kubectl delete sriovnetworknodepolicy policy-1 -n sriov-network-operator`。**必须在进入步骤 4 之前等待同步完成并确认节点已解除 cordon**，否则卸载 operator 后节点会永久卡在 `SchedulingDisabled`：执行 `kubectl get sriovnetworknodestate <节点名> -n sriov-network-operator -o jsonpath='{.status.syncStatus}'` 预期输出 `Succeeded`，再执行 `kubectl get node <节点名>` 预期状态为 `Ready`（无 `SchedulingDisabled`），且 `kubectl get node <节点名> -o jsonpath='{.status.allocatable}'` 中 `intelnics` 消失或归零。
4. 卸载 operator：`helm uninstall -n sriov-network-operator sriov-network-operator`。验证：`kubectl get -n sriov-network-operator all` 不再列出 operator Deployment 与 DaemonSet。卸载不删除 CRD 与其中的 CR；删除 namespace（可选）会删除其下全部 policy、SriovNetwork、NodeState，执行前先 `kubectl get ... -o yaml` 备份。
5. 卸载 Multus：按安装时使用的同一 tag 执行 `kubectl delete -f <同一 multus-daemonset-thick.yml URL>`。验证：`kubectl get pods -A | grep -i multus` 无输出。

**风险提示。** 节点上已创建的 VF、绑定的驱动与写入的配置不会因卸载自动恢复，证据不足，本文不给具体救火步骤。`numVfs: 0` 重置流程未验证，见 issue #1124（关闭评论称由 PR #1122 修复，修复代码未核）。回滚前先在测试节点验证。

## 常见问题

### 自顶向下定位顺序

1. 节点 PF 上限：`cat /sys/class/net/<PF名>/device/sriov_totalvfs`
2. IOMMU：`readlink /sys/bus/pci/devices/<BDF>/iommu_group`
3. VF 层：`cat /sys/class/net/<PF名>/device/sriov_numvfs`
4. operator 与 NodeState：`kubectl get sriovnetworknodestate <节点名> -n sriov-network-operator -o yaml`
5. device plugin：`kubectl get pods -n sriov-network-operator -l app=sriov-device-plugin -o wide`
6. Multus 与 NAD：`kubectl get networkattachmentdefinition -A`
7. Pod 内：`kubectl exec -it <Pod名> -- ip addr show`

### 现象 → 原因 → 检查 → 处理

- **`cannot find a network-attachment-definition (%s) in namespace (%s)`**，事件 `NoNetworkFound`。原因：注解引用的 NAD 名或 namespace 不对。检查：`kubectl get networkattachmentdefinition -A`。处理：跨 namespace 用 `<namespace>/<name>`。（Multus `pkg/k8sclient/k8sclient.go` 第 302 行，逐字一致。）
- **`LoadConf(): VF pci addr is required`**。原因：sriov CNI 未拿到 deviceID，通常是 NAD 的 `k8s.v1.cni.cncf.io/resourceName` 注解缺失或与资源名不一致。检查：对比注解、Pod 请求、allocatable 名称。处理：三者改为完全相同。（sriov-cni `pkg/config/config.go` 第 49 行。）
- **`cannot config SRIOV device: NumVfs (%d) is larger than TotalVfs (%d)`**。原因：`numVfs` 超过 `sriov_totalvfs`。检查：第 1 层命令。处理：降低 `numVfs`。（operator `sriov.go` 第 490 行。）
- **`reached maximum number of allowed reboots (%d) while trying to configure node`**，事件 `RebootLimitReached`。原因：同一 generation 内重启超过上限（`MaxRebootsPerGeneration` 为 5）。检查：`kubectl get events -n sriov-network-operator --sort-by='.lastTimestamp'`。处理：不反复 apply；修复驱动或内核参数根因后，修改 policy 的 `spec` 字段触发新的 `metadata.generation` 即可重置重启计数。（operator `daemon.go` 第 437 行。）
- **`cannot bind driver %s to device %s, make sure IOMMU is enabled in BIOS`**。原因：读取 `iommu_group` 失败。检查：第 2 层命令。处理：检查内核 IOMMU 参数；BIOS 菜单项名称因服务器厂商而异，常见为 SR-IOV Global Enable 与 Intel VT-d / AMD IOMMU。（operator `kernel.go` 第 129 行。）
- **`non-zero vlan id must be configured to set vlan QoS to a non-zero value`**。原因：设置了 `vlanQoS` 却 `vlan` 为 0。检查：SriovNetwork 的 `vlan` 与 `vlanQoS`。处理：vlan 为 0 时不设置 `vlanQoS`。（sriov-cni `config.go` 第 125 行。）
- **`Insufficient <资源名>`**（Pod Pending）。原因：allocatable 不足。requests 与 limits 不等不会进 Pending——API server 在创建阶段直接拒收。检查：第 3 项验证命令。处理：核对资源名与数量；Pod 根本没建出来时，先查 requests 与 limits 是否相等。
- **drain 超时（`syncStatus: InProgress`）**：先按步骤 4 查阻塞排水的 Pod（PDB、长终止）并解除阻塞；仍不变则保留 config daemon 日志，转 [issue #306](https://github.com/k8snetworkplumbingwg/sriov-network-operator/issues/306)（个案，本文不给通用修复）。
- **eSwitch 切换失败**：保留 config daemon 日志中 `can't set eSwitch mode` 原文与设备 PCI 地址，转 [issue #1015](https://github.com/k8snetworkplumbingwg/sriov-network-operator/issues/1015)（个案，本文不给修复；switchdev 不在本文范围）。
- **VF 配置后 Pod 无流量**：先确认 NodeState 为 `Succeeded`、allocatable 正确，再按验证第 6 条测连通；仍不通则保留 config daemon 日志与 NAD、`network-status` 输出。个案，未定位到可引用的上游 issue，本文不给修复。

### 来源与未取证项

来源：operator `doc/quickstart.md`、`doc/api/`、`pkg/daemon`；Multus `pkg/k8sclient/k8sclient.go`；sriov-cni `pkg/config/config.go`；内核 PCI SR-IOV 文档。

版本快照（查询 2026-04-12）：operator v1.7.0；Multus v4.3.2；device plugin v3.11.0；sriov-cni v2.10.0；K8s 1.30+（operator README）。

未取证项（不写具体做法）：mlxconfig 固件、BIOS 菜单、VF 重启持久化、性能数据、switchdev 行为差异、互通测试命令。
