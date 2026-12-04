import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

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
        { label: '理解', items: [{ autogenerate: { directory: 'explain' } }] },
        { label: '操作', items: [{ autogenerate: { directory: 'operate' } }] },
        { label: '决策', items: [{ autogenerate: { directory: 'decide' } }] },
      ],
    }),
  ],
});
