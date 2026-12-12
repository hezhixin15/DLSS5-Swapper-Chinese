'use strict';

// Only these destinations may be opened by the renderer, never arbitrary URLs.
const links = Object.freeze({
  github: 'https://github.com/rakanki911/DLSS5-Swapper',
  releases: 'https://github.com/rakanki911/DLSS5-Swapper/releases/latest',
  coffee: 'https://buymeacoffee.com/rakanki911',
  zhGithub: 'https://github.com/hezhixin15/DLSS5-Swapper-Chinese',
  zhReleases: 'https://github.com/hezhixin15/DLSS5-Swapper-Chinese/releases/latest',
  zhGitee: 'https://gitee.com/hezhixin15/DLSS5-Swapper-Chinese',
  panBaidu: 'https://pan.baidu.com/s/1Xf_STLZMwyrVWU2Wkb-zzg?pwd=1234',
  panQuark: 'https://pan.quark.cn/s/d9841df3d4a3',
  pan139: 'https://yun.139.com/shareweb/#/w/i/2zwShxe2GsCg3'
});
function projectUrl(key) {
  return typeof key === 'string' && Object.hasOwn(links, key) ? links[key] : null;
}
module.exports = { links, projectUrl };
