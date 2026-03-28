# 武汉大学校园地理信息系统

基于 OpenLayers、ECharts 和 OpenStreetMap 路网数据实现的课程实践项目，支持真实点位维护、设施分类查询、地图联动、统计分析，以及基于真实路网的最近设施推荐。

## 功能

- 真实点位的新增、修改、删除与导出
- 校园设施分类查询与关键词筛选
- 地图点位、详情面板、列表联动
- 基于真实路网图结构的最近设施推荐
- 设施分类统计图表

## 目录结构

```text
.
├─ index.html
├─ Libs/
├─ Scripts/
├─ Styles/
├─ data/
└─ tools/
```

## 运行方式

直接用浏览器打开 `index.html` 即可：

```text
file:///.../GIS工程设计与实践_by_lsx/index.html
```

推荐首次打开后按一次 `Ctrl+F5` 强制刷新。

## 数据说明

- `data/whuCampusData.js`：当前正式点位数据与类别配置
- `data/whu-campus-pois.json`：点位导出 JSON 备份
- `data/whuRoadNetwork.js`：已提取好的武汉大学附近真实路网数据

## 路网更新

如果后续补充了更多点位，或希望重新提取附近路网，可准备新的 `.osm.pbf` 文件后运行：

```powershell
python tools/extract_whu_roads.py C:\path\to\your.osm.pbf
```

脚本会自动根据 `data/whuCampusData.js` 中的点位范围生成新的 `data/whuRoadNetwork.js`。

## 发布建议

这个目录已经整理成可直接作为 GitHub 仓库使用的前端项目结构。
如果要发布到 GitHub Pages，默认入口文件就是 `index.html`。
