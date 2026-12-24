import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import atlasInlineDiagrams from './src/plugins/rehype-inline-diagrams.mjs';

export default defineConfig({
  site: 'https://ai-atlas.kitsnail87.workers.dev',
  integrations: [
    starlight({
      title: 'AI Atlas',
      description: '把 AI 技术拆开、跑通、想明白的一处索引',
      defaultLocale: 'root',
      locales: { root: { label: '简体中文', lang: 'zh-CN' } },
      customCss: ['./src/styles/custom.css'],
      components: { PageTitle: './src/components/PageTitle.astro' },
      lastUpdated: true,
      editLink: { baseUrl: 'https://github.com/kitsnail/ai-atlas/edit/main/' },
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/kitsnail/ai-atlas' }],
      expressiveCode: { themes: ['github-light', 'github-dark'] },
      sidebar: [
        {
          label: '理解',
          items: [
            { label: '集群总览', collapsed: true, items: [{ autogenerate: { directory: 'explain/cluster' } }] },
            { label: 'GPU 体系结构', collapsed: true, items: [{ autogenerate: { directory: 'explain/gpu' } }] },
            { label: '异构算力', collapsed: true, items: [{ autogenerate: { directory: 'explain/heterogeneous' } }] },
            { label: '推理集群', collapsed: true, items: [{ autogenerate: { directory: 'explain/inference' } }] },
            { label: '训练集群', collapsed: true, items: [{ autogenerate: { directory: 'explain/training' } }] },
            { label: 'AI 网络', collapsed: true, items: [{ autogenerate: { directory: 'explain/network' } }] },
            { label: 'AI 存储', collapsed: true, items: [{ autogenerate: { directory: 'explain/storage' } }] },
            { label: '超节点', collapsed: true, items: [{ autogenerate: { directory: 'explain/supernode' } }] },
            { label: 'Ray 分布式运行时', collapsed: true, items: [{ autogenerate: { directory: 'explain/ray' } }] },
            { label: '基础设施', collapsed: true, items: [{ autogenerate: { directory: 'explain/infra' } }] },
          ],
        },
        {
          label: '操作',
          items: [{ label: '基础设施', collapsed: false, items: [{ autogenerate: { directory: 'operate/infra' } }] }],
        },
        {
          label: '决策',
          items: [
            { label: '推理集群', collapsed: false, items: [{ autogenerate: { directory: 'decide/inference' } }] },
            { label: '基础设施', collapsed: false, items: [{ autogenerate: { directory: 'decide/infra' } }] },
          ],
        },
      ],
    }),
    atlasInlineDiagrams(),
  ],
});
