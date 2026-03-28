var campusApp = {
    map: null,
    overlay: null,
    roadLayer: null,
    poiLayer: null,
    recommendLayer: null,
    chart: null,
    categoryState: {},
    currentTheme: "default",
    currentSelectedId: null,
    currentRecommendationId: null,
    roadFeatureCount: 0,
    roadGraph: null,
    poiSnapCache: {},
    pois: [],
    editingPoiId: null,
    storageKey: "whu-campus-pois-v2"
};

function initCampusApp() {
    setupCampusState();
    loadPoiState();
    buildRoadGraph();
    initCampusMap();
    renderCategoryChips();
    renderLegend();
    populateSelectors();
    populateEditorCategorySelector();
    renderPoiLayer();
    renderPoiList();
    renderStatsChart();
    updateMetrics();
    updateRoadSummary();
    bindCampusEvents();
    resetCampusView();
    updateRouteHint();
    resetPoiEditor();
}

function setupCampusState() {
    var categories = WHU_CAMPUS_DATA.categories;
    var key;
    for (key in categories) {
        if (categories.hasOwnProperty(key)) {
            campusApp.categoryState[key] = true;
        }
    }
}

function loadPoiState() {
    var storedText;
    try {
        storedText = window.localStorage ? window.localStorage.getItem(campusApp.storageKey) : null;
    } catch (e) {
        storedText = null;
    }

    if (storedText) {
        try {
            campusApp.pois = JSON.parse(storedText);
            return;
        } catch (e2) {
            campusApp.pois = clonePoiList(WHU_CAMPUS_DATA.draftPois || []);
            return;
        }
    }

    campusApp.pois = clonePoiList(WHU_CAMPUS_DATA.draftPois || []);
}

function persistPoiState() {
    try {
        if (window.localStorage) {
            window.localStorage.setItem(campusApp.storageKey, JSON.stringify(campusApp.pois));
        }
    } catch (e) {
    }
}

function clonePoiList(pois) {
    var result = [];
    var i;
    for (i = 0; i < pois.length; i++) {
        result.push({
            id: pois[i].id,
            name: pois[i].name,
            category: pois[i].category,
            campus: pois[i].campus,
            lon: Number(pois[i].lon),
            lat: Number(pois[i].lat)
        });
    }
    return result;
}

function buildRoadGraph() {
    var graph = {
        nodes: {},
        adjacency: {},
        nodeIds: []
    };
    var features = window.WHU_ROAD_NETWORK && WHU_ROAD_NETWORK.features ? WHU_ROAD_NETWORK.features : [];
    var i;

    campusApp.roadFeatureCount = features.length;
    for (i = 0; i < features.length; i++) {
        addFeatureToRoadGraph(graph, features[i]);
    }
    campusApp.roadGraph = graph;
    campusApp.poiSnapCache = {};
}

function addFeatureToRoadGraph(graph, feature) {
    if (!feature || !feature.geometry || feature.geometry.type !== "LineString") {
        return;
    }

    var coordinates = feature.geometry.coordinates || [];
    var properties = feature.properties || {};
    var highway = properties.highway || "";
    var i;

    for (i = 0; i < coordinates.length - 1; i++) {
        addRoadSegment(graph, coordinates[i], coordinates[i + 1], highway);
    }
}

function addRoadSegment(graph, fromCoord, toCoord, highway) {
    if (!fromCoord || !toCoord) {
        return;
    }

    var fromId = ensureRoadNode(graph, fromCoord);
    var toId = ensureRoadNode(graph, toCoord);
    var distance = getDistance(fromCoord[0], fromCoord[1], toCoord[0], toCoord[1]);

    if (!distance) {
        return;
    }

    graph.adjacency[fromId].push({ to: toId, weight: distance, highway: highway });
    graph.adjacency[toId].push({ to: fromId, weight: distance, highway: highway });
}

function ensureRoadNode(graph, coord) {
    var id = getRoadNodeKey(coord[0], coord[1]);
    if (!graph.nodes[id]) {
        graph.nodes[id] = {
            id: id,
            lon: coord[0],
            lat: coord[1]
        };
        graph.adjacency[id] = [];
        graph.nodeIds.push(id);
    }
    return id;
}

function getRoadNodeKey(lon, lat) {
    return lon.toFixed(7) + "," + lat.toFixed(7);
}

function initCampusMap() {
    var osmLayer = new ol.layer.Tile({
        source: new ol.source.OSM()
    });

    campusApp.roadLayer = createRoadLayer();
    campusApp.poiLayer = new ol.layer.Vector({
        source: new ol.source.Vector()
    });
    campusApp.recommendLayer = new ol.layer.Vector({
        source: new ol.source.Vector()
    });

    campusApp.map = new ol.Map({
        target: "map",
        layers: [osmLayer, campusApp.roadLayer, campusApp.recommendLayer, campusApp.poiLayer],
        view: new ol.View({
            center: ol.proj.fromLonLat(WHU_CAMPUS_DATA.center),
            zoom: 13,
            minZoom: 4,
            maxZoom: 20
        }),
        controls: ol.control.defaults({ attribution: true })
    });

    campusApp.overlay = new ol.Overlay({
        element: document.getElementById("popup"),
        autoPan: true,
        autoPanAnimation: { duration: 200 }
    });
    campusApp.map.addOverlay(campusApp.overlay);
}

function createRoadLayer() {
    var features = [];
    if (window.WHU_ROAD_NETWORK && WHU_ROAD_NETWORK.features && WHU_ROAD_NETWORK.features.length) {
        features = new ol.format.GeoJSON().readFeatures(WHU_ROAD_NETWORK, {
            featureProjection: "EPSG:3857"
        });
    }

    return new ol.layer.Vector({
        source: new ol.source.Vector({
            features: features
        }),
        style: function (feature) {
            return getRoadStyle(feature.get("highway"));
        }
    });
}

function bindCampusEvents() {
    $("#popup-closer").on("click", function () {
        campusApp.overlay.setPosition(undefined);
        return false;
    });

    $("#search-input").on("input", function () {
        refreshAllViews();
    });

    campusApp.map.on("singleclick", function (evt) {
        var feature = campusApp.map.forEachFeatureAtPixel(evt.pixel, function (item) {
            return item;
        });

        if (feature && feature.get("featureType") === "poi") {
            focusOnPoi(feature.get("data").id, true, true);
            return;
        }

        var lonLat = ol.proj.toLonLat(evt.coordinate);
        $("#editor-lon").val(lonLat[0].toFixed(6));
        $("#editor-lat").val(lonLat[1].toFixed(6));
        setEditorStatus("已从地图读取坐标，可直接保存当前点位。");
    });

    campusApp.map.on("pointermove", function (evt) {
        campusApp.map.getTargetElement().style.cursor = campusApp.map.hasFeatureAtPixel(evt.pixel) ? "pointer" : "crosshair";
    });

    $(window).on("resize", function () {
        if (campusApp.chart) {
            campusApp.chart.resize();
        }
    });
}

function populateEditorCategorySelector() {
    var select = $("#editor-category");
    var categories = WHU_CAMPUS_DATA.categories;
    var key;

    select.empty();
    for (key in categories) {
        if (categories.hasOwnProperty(key)) {
            select.append($("<option></option>").val(key).text(categories[key].name));
        }
    }
}

function renderCategoryChips() {
    var container = $("#category-grid");
    var categories = WHU_CAMPUS_DATA.categories;
    var key;
    container.empty();

    for (key in categories) {
        if (categories.hasOwnProperty(key)) {
            var chip = $("<button></button>");
            chip.addClass("category-chip active");
            chip.attr("type", "button");
            chip.attr("data-category", key);
            chip.css("background", categories[key].color);
            chip.text(categories[key].name);
            chip.on("click", function () {
                var category = $(this).attr("data-category");
                campusApp.categoryState[category] = !campusApp.categoryState[category];
                $(this).toggleClass("active", campusApp.categoryState[category]);
                $(this).css("background", campusApp.categoryState[category] ? WHU_CAMPUS_DATA.categories[category].color : "#e7f0ef");
                refreshAllViews();
            });
            container.append(chip);
        }
    }
}

function renderLegend() {
    var container = $("#legend-items");
    var categories = WHU_CAMPUS_DATA.categories;
    var key;
    container.empty();

    for (key in categories) {
        if (categories.hasOwnProperty(key)) {
            var row = $("<div></div>").addClass("legend-item");
            row.append($("<span></span>").addClass("legend-dot").css("background", categories[key].color));
            row.append(document.createTextNode(categories[key].name));
            container.append(row);
        }
    }
}

function populateSelectors() {
    var start = $("#start-point");
    var target = $("#target-category");
    var categories = WHU_CAMPUS_DATA.categories;
    var points = campusApp.pois;
    var key;
    var i;
    var previousStart = start.val();
    var previousTarget = target.val();

    start.empty();
    for (i = 0; i < points.length; i++) {
        start.append($("<option></option>").val(points[i].id).text(points[i].name));
    }
    if (previousStart && getPoiById(previousStart)) {
        start.val(previousStart);
    }

    target.empty();
    for (key in categories) {
        if (categories.hasOwnProperty(key)) {
            target.append($("<option></option>").val(key).text(categories[key].name));
        }
    }
    target.val(previousTarget || "canteen");
}

function renderPoiLayer() {
    var source = campusApp.poiLayer.getSource();
    var pois = getVisiblePois();
    var i;

    source.clear();
    for (i = 0; i < pois.length; i++) {
        var feature = new ol.Feature({
            geometry: new ol.geom.Point(ol.proj.fromLonLat([pois[i].lon, pois[i].lat])),
            featureType: "poi",
            data: pois[i]
        });
        feature.setStyle(getPoiStyle(
            pois[i],
            pois[i].id === campusApp.currentSelectedId,
            pois[i].id === campusApp.currentRecommendationId
        ));
        source.addFeature(feature);
    }
}

function renderPoiList() {
    var list = $("#poi-list");
    var pois = getVisiblePois();
    var i;

    list.empty();
    $("#list-count").text(pois.length + " items");

    if (!pois.length) {
        list.append('<div class="empty-state">当前筛选条件下没有设施点。</div>');
        return;
    }

    for (i = 0; i < pois.length; i++) {
        var poi = pois[i];
        var item = $("<div></div>").addClass("poi-item").attr("data-id", poi.id);
        if (poi.id === campusApp.currentSelectedId) {
            item.addClass("active");
        }
        if (poi.id === campusApp.editingPoiId) {
            item.addClass("is-editing");
        }
        item.append('<div class="poi-name">' + poi.name + '</div>');
        item.append('<div class="poi-meta">类别：' + getCategoryName(poi.category) + '<br />学部：' + safeText(poi.campus) + '<br />经度：' + poi.lon.toFixed(6) + '<br />纬度：' + poi.lat.toFixed(6) + '</div>');
        item.on("click", function () {
            focusOnPoi($(this).attr("data-id"), true, true);
        });
        list.append(item);
    }
}

function renderStatsChart() {
    var element = document.getElementById("stats-chart");
    var categories = WHU_CAMPUS_DATA.categories;
    var pois = getVisiblePois();
    var names = [];
    var values = [];
    var colors = [];
    var key;
    var i;

    if (!campusApp.chart) {
        campusApp.chart = echarts.init(element);
    }

    for (key in categories) {
        if (categories.hasOwnProperty(key)) {
            var count = 0;
            for (i = 0; i < pois.length; i++) {
                if (pois[i].category === key) {
                    count++;
                }
            }
            names.push(categories[key].name);
            values.push(count);
            colors.push(categories[key].color);
        }
    }

    campusApp.chart.setOption({
        backgroundColor: "transparent",
        grid: { left: 20, right: 18, top: 20, bottom: 26, containLabel: true },
        xAxis: {
            type: "value",
            axisLine: { show: false },
            axisTick: { show: false },
            splitLine: { lineStyle: { color: "rgba(66, 97, 109, 0.12)" } }
        },
        yAxis: {
            type: "category",
            data: names,
            axisLine: { show: false },
            axisTick: { show: false }
        },
        series: [{
            type: "bar",
            data: values,
            barWidth: 16,
            itemStyle: {
                color: function (params) {
                    return colors[params.dataIndex];
                },
                borderRadius: [0, 8, 8, 0]
            },
            label: {
                show: true,
                position: "right",
                color: "#35505d"
            }
        }]
    });
}

function refreshAllViews() {
    populateSelectors();
    renderPoiLayer();
    renderPoiList();
    renderStatsChart();
    updateMetrics();
}

function resetPoiEditor() {
    campusApp.editingPoiId = null;
    $("#editor-name").val("");
    $("#editor-campus").val("");
    $("#editor-lon").val("");
    $("#editor-lat").val("");
    $("#editor-category").val(Object.keys(WHU_CAMPUS_DATA.categories)[0]);
    setEditorStatus("当前为新建模式。点击地图选择位置后保存。");
    renderPoiList();
}

function setEditorStatus(text) {
    $("#editor-status").html(text);
}

function fillEditorFromPoi(poi) {
    if (!poi) {
        return;
    }
    campusApp.editingPoiId = poi.id;
    $("#editor-name").val(poi.name);
    $("#editor-category").val(poi.category);
    $("#editor-campus").val(poi.campus || "");
    $("#editor-lon").val(Number(poi.lon).toFixed(6));
    $("#editor-lat").val(Number(poi.lat).toFixed(6));
    setEditorStatus("已载入“" + poi.name + "”，修改后点击“保存点位”即可更新。");
    renderPoiList();
}

function savePoiFromEditor() {
    var name = $.trim($("#editor-name").val());
    var category = $("#editor-category").val();
    var campus = $.trim($("#editor-campus").val());
    var lon = parseFloat($.trim($("#editor-lon").val()));
    var lat = parseFloat($.trim($("#editor-lat").val()));
    var poi = null;

    if (!name) {
        setEditorStatus("请先输入点位名称。");
        return;
    }
    if (!category || !WHU_CAMPUS_DATA.categories[category]) {
        setEditorStatus("请选择一个有效类别。");
        return;
    }
    if (!isFinite(lon) || !isFinite(lat)) {
        setEditorStatus("请先点击地图或手动填写有效经纬度。");
        return;
    }

    if (campusApp.editingPoiId) {
        poi = getPoiById(campusApp.editingPoiId);
    }

    if (!poi) {
        poi = {
            id: "poi-" + new Date().getTime(),
            name: "",
            category: category,
            campus: campus,
            lon: lon,
            lat: lat
        };
        campusApp.pois.push(poi);
        campusApp.editingPoiId = poi.id;
    }

    poi.name = name;
    poi.category = category;
    poi.campus = campus;
    poi.lon = lon;
    poi.lat = lat;

    campusApp.currentSelectedId = poi.id;
    campusApp.currentRecommendationId = null;
    campusApp.poiSnapCache = {};
    campusApp.recommendLayer.getSource().clear();
    persistPoiState();
    refreshAllViews();
    focusOnPoi(poi.id, false, false);
    setEditorStatus("点位已保存，可继续修改或新增下一个点。");
}

function deleteSelectedPoi() {
    var id = campusApp.editingPoiId || campusApp.currentSelectedId;
    var nextPois = [];
    var i;

    if (!id) {
        setEditorStatus("当前没有选中的点位可删除。");
        return;
    }

    for (i = 0; i < campusApp.pois.length; i++) {
        if (campusApp.pois[i].id !== id) {
            nextPois.push(campusApp.pois[i]);
        }
    }

    campusApp.pois = nextPois;
    campusApp.currentSelectedId = null;
    campusApp.currentRecommendationId = null;
    campusApp.editingPoiId = null;
    campusApp.poiSnapCache = {};
    campusApp.recommendLayer.getSource().clear();
    persistPoiState();
    refreshAllViews();
    resetPoiEditor();
    updateRouteHint();
    setEditorStatus("已删除当前点位。");
}

function exportPoiData() {
    var text = JSON.stringify(campusApp.pois, null, 2);
    var blob = new Blob([text], { type: "application/json;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = "whu-campus-pois.json";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setEditorStatus("已导出当前点位数据。");
}

function recommendNearestFacility() {
    var startId = $("#start-point").val();
    var targetCategory = $("#target-category").val();
    var start = getPoiById(startId);
    var candidates = [];
    var i;

    for (i = 0; i < campusApp.pois.length; i++) {
        if (campusApp.pois[i].category === targetCategory && campusApp.pois[i].id !== startId) {
            candidates.push(campusApp.pois[i]);
        }
    }

    if (!start || !candidates.length) {
        $("#route-summary").html("当前类别下还没有可用于推荐的目标点位。");
        return;
    }

    if (campusApp.roadGraph && campusApp.roadGraph.nodeIds.length) {
        recommendByRoadDistance(start, targetCategory, candidates);
        return;
    }
    recommendByStraightDistance(start, targetCategory, candidates);
}

function recommendByStraightDistance(start, targetCategory, candidates) {
    var minDist = Number.MAX_VALUE;
    var best = null;
    var i;

    for (i = 0; i < candidates.length; i++) {
        var dist = getDistance(start.lon, start.lat, candidates[i].lon, candidates[i].lat);
        if (dist < minDist) {
            minDist = dist;
            best = candidates[i];
        }
    }

    if (!best) {
        return;
    }

    campusApp.currentRecommendationId = best.id;
    campusApp.currentSelectedId = best.id;
    renderPoiLayer();
    renderPoiList();
    renderDetailCard(best, start, minDist, "straight");
    drawRecommendationStraightLine(start, best);

    $("#route-summary").html(
        "<strong>最近设施推荐</strong><br />" +
        "起点：" + start.name + "<br />" +
        "类别：" + getCategoryName(targetCategory) + "<br />" +
        "推荐：" + best.name + "<br />" +
        "直线距离：" + minDist.toFixed(0) + " m"
    );

    fitRecommendationExtent();
}

function recommendByRoadDistance(start, targetCategory, candidates) {
    var startSnap = getSnappedNodeForPoi(start);
    var i;

    if (!startSnap) {
        recommendByStraightDistance(start, targetCategory, candidates);
        return;
    }

    var shortestTree = runDijkstra(startSnap.nodeId);
    var best = null;
    var bestSnap = null;
    var bestTotal = Number.MAX_VALUE;

    for (i = 0; i < candidates.length; i++) {
        var candidateSnap = getSnappedNodeForPoi(candidates[i]);
        if (!candidateSnap) {
            continue;
        }

        var roadDistance = shortestTree.distances[candidateSnap.nodeId];
        if (roadDistance === undefined || roadDistance === Number.MAX_VALUE) {
            continue;
        }

        var totalDistance = startSnap.snapDistance + roadDistance + candidateSnap.snapDistance;
        if (totalDistance < bestTotal) {
            bestTotal = totalDistance;
            best = candidates[i];
            bestSnap = candidateSnap;
        }
    }

    if (!best || !bestSnap) {
        recommendByStraightDistance(start, targetCategory, candidates);
        return;
    }

    var pathNodeIds = reconstructPath(shortestTree.previous, startSnap.nodeId, bestSnap.nodeId);
    var routeCoords = buildRouteCoordinates(start, best, startSnap, bestSnap, pathNodeIds);

    campusApp.currentRecommendationId = best.id;
    campusApp.currentSelectedId = best.id;
    renderPoiLayer();
    renderPoiList();
    renderDetailCard(best, start, bestTotal, "road");
    drawRecommendationRoute(routeCoords);

    $("#route-summary").html(
        "<strong>最近设施推荐</strong><br />" +
        "起点：" + start.name + "<br />" +
        "类别：" + getCategoryName(targetCategory) + "<br />" +
        "推荐：" + best.name + "<br />" +
        "道路距离：" + bestTotal.toFixed(0) + " m"
    );

    fitRecommendationExtent();
}

function clearRecommendation() {
    campusApp.currentRecommendationId = null;
    campusApp.recommendLayer.getSource().clear();
    renderPoiLayer();
    updateRouteHint();
}

function updateRouteHint() {
    if (campusApp.roadGraph && campusApp.roadGraph.nodeIds.length) {
        $("#route-summary").html("选择起点和目标类别后，系统将优先按真实路网距离推荐最近设施。");
    } else {
        $("#route-summary").html("当前缺少路网数据，系统将退回直线距离推荐。");
    }
}

function drawRecommendationStraightLine(start, poi) {
    drawRecommendationRoute([
        [start.lon, start.lat],
        [poi.lon, poi.lat]
    ], true);
}

function drawRecommendationRoute(routeCoords, dashed) {
    var source = campusApp.recommendLayer.getSource();
    var transformedCoords = [];
    var i;

    source.clear();
    if (!routeCoords || routeCoords.length < 2) {
        return;
    }

    for (i = 0; i < routeCoords.length; i++) {
        transformedCoords.push(ol.proj.fromLonLat(routeCoords[i]));
    }

    var line = new ol.Feature({
        geometry: new ol.geom.LineString(transformedCoords)
    });
    line.setStyle(new ol.style.Style({
        stroke: new ol.style.Stroke({
            color: "#f4a261",
            width: 4,
            lineDash: dashed ? [10, 10] : undefined
        })
    }));
    source.addFeature(line);
}

function fitRecommendationExtent() {
    var extent = campusApp.recommendLayer.getSource().getExtent();
    if (!extent || !isFinite(extent[0])) {
        return;
    }

    campusApp.map.getView().fit(extent, {
        padding: [120, 120, 120, 120],
        duration: 500,
        maxZoom: 17
    });
}

function getSnappedNodeForPoi(poi) {
    if (!poi) {
        return null;
    }
    if (campusApp.poiSnapCache[poi.id]) {
        return campusApp.poiSnapCache[poi.id];
    }

    var graph = campusApp.roadGraph;
    var nodeIds;
    var i;
    var bestId = null;
    var bestDistance = Number.MAX_VALUE;

    if (!graph || !graph.nodeIds.length) {
        return null;
    }

    nodeIds = graph.nodeIds;
    for (i = 0; i < nodeIds.length; i++) {
        var node = graph.nodes[nodeIds[i]];
        var dist = getDistance(poi.lon, poi.lat, node.lon, node.lat);
        if (dist < bestDistance) {
            bestDistance = dist;
            bestId = node.id;
        }
    }

    if (!bestId) {
        return null;
    }

    campusApp.poiSnapCache[poi.id] = {
        nodeId: bestId,
        snapDistance: bestDistance
    };
    return campusApp.poiSnapCache[poi.id];
}

function runDijkstra(startNodeId) {
    var graph = campusApp.roadGraph;
    var distances = {};
    var previous = {};
    var heap = new MinHeap();
    var visited = {};
    var nodeIds = graph.nodeIds;
    var i;

    for (i = 0; i < nodeIds.length; i++) {
        distances[nodeIds[i]] = Number.MAX_VALUE;
    }
    distances[startNodeId] = 0;
    heap.push(startNodeId, 0);

    while (!heap.isEmpty()) {
        var current = heap.pop();
        var currentId = current.nodeId;
        if (visited[currentId]) {
            continue;
        }
        visited[currentId] = true;

        var neighbors = graph.adjacency[currentId] || [];
        for (i = 0; i < neighbors.length; i++) {
            var next = neighbors[i];
            var nextDistance = distances[currentId] + next.weight;
            if (nextDistance < distances[next.to]) {
                distances[next.to] = nextDistance;
                previous[next.to] = currentId;
                heap.push(next.to, nextDistance);
            }
        }
    }

    return {
        distances: distances,
        previous: previous
    };
}

function reconstructPath(previous, startNodeId, endNodeId) {
    var path = [];
    var cursor = endNodeId;

    while (cursor) {
        path.push(cursor);
        if (cursor === startNodeId) {
            break;
        }
        cursor = previous[cursor];
    }

    if (!path.length || path[path.length - 1] !== startNodeId) {
        return [];
    }

    path.reverse();
    return path;
}

function buildRouteCoordinates(startPoi, endPoi, startSnap, endSnap, pathNodeIds) {
    var coords = [];
    var graph = campusApp.roadGraph;
    var i;

    appendUniqueCoord(coords, [startPoi.lon, startPoi.lat]);
    appendUniqueCoord(coords, [graph.nodes[startSnap.nodeId].lon, graph.nodes[startSnap.nodeId].lat]);

    for (i = 0; i < pathNodeIds.length; i++) {
        var node = graph.nodes[pathNodeIds[i]];
        appendUniqueCoord(coords, [node.lon, node.lat]);
    }

    appendUniqueCoord(coords, [graph.nodes[endSnap.nodeId].lon, graph.nodes[endSnap.nodeId].lat]);
    appendUniqueCoord(coords, [endPoi.lon, endPoi.lat]);
    return coords;
}

function appendUniqueCoord(coords, coord) {
    var last = coords.length ? coords[coords.length - 1] : null;
    if (!last || last[0] !== coord[0] || last[1] !== coord[1]) {
        coords.push(coord);
    }
}

function focusOnPoi(id, showPopup, alsoEdit) {
    var poi = getPoiById(id);
    if (!poi) {
        return;
    }

    campusApp.currentSelectedId = id;
    renderPoiLayer();
    renderPoiList();
    renderDetailCard(poi, null, null, null);

    var coordinate = ol.proj.fromLonLat([poi.lon, poi.lat]);
    campusApp.map.getView().animate({ center: coordinate, zoom: 16, duration: 400 });
    if (showPopup) {
        renderPopup(poi, coordinate);
    }
    if (alsoEdit) {
        fillEditorFromPoi(poi);
    }
}

function renderPopup(poi, coordinate) {
    $("#popup-content").html(
        '<div class="popup-title">' + poi.name + '</div>' +
        '<div class="popup-meta">类别：' + getCategoryName(poi.category) + '<br />学部：' + safeText(poi.campus) + '<br />经度：' + poi.lon.toFixed(6) + '<br />纬度：' + poi.lat.toFixed(6) + '</div>'
    );
    campusApp.overlay.setPosition(coordinate);
}

function renderDetailCard(poi, start, distance, distanceMode) {
    var extra = "";
    var label = distanceMode === "road" ? "道路距离" : "直线距离";

    if (start && distance !== null) {
        extra = '<br />起点：' + start.name + '<br />' + label + '：' + distance.toFixed(0) + ' m';
    }

    $("#detail-body").html(
        '<div class="detail-title">' + poi.name + '</div>' +
        '<span class="detail-tag" style="background:' + WHU_CAMPUS_DATA.categories[poi.category].color + ';">' + getCategoryName(poi.category) + '</span>' +
        '<div class="detail-meta">学部：' + safeText(poi.campus) + '<br />经度：' + poi.lon.toFixed(6) + '<br />纬度：' + poi.lat.toFixed(6) + extra + '</div>' +
        '<div class="detail-desc">该点位已进入当前正式数据集，新增或修改后会立刻参与分类查询、统计分析和道路距离推荐。</div>'
    );
}

function resetCampusView() {
    campusApp.map.getView().animate({
        center: ol.proj.fromLonLat(WHU_CAMPUS_DATA.center),
        zoom: 13,
        duration: 500
    });
}

function switchTheme(themeName, button) {
    campusApp.currentTheme = themeName;
    document.body.className = themeName === "default" ? "" : "theme-" + themeName;
    $(".toolbar-btn").removeClass("active");
    $(button).addClass("active");
    renderPoiLayer();
}

function getVisiblePois() {
    var keyword = $.trim($("#search-input").val() || "").toLowerCase();
    var result = [];
    var i;

    for (i = 0; i < campusApp.pois.length; i++) {
        var poi = campusApp.pois[i];
        if (!campusApp.categoryState[poi.category]) {
            continue;
        }
        if (keyword && poi.name.toLowerCase().indexOf(keyword) === -1) {
            continue;
        }
        result.push(poi);
    }
    return result;
}

function getPoiById(id) {
    var i;
    for (i = 0; i < campusApp.pois.length; i++) {
        if (campusApp.pois[i].id === id) {
            return campusApp.pois[i];
        }
    }
    return null;
}

function getPoiStyle(poi, selected, recommended) {
    var radius = recommended ? 12 : (selected ? 11 : 8);
    var strokeColor = recommended ? "#f4a261" : (selected ? "#ffffff" : "rgba(255,255,255,0.7)");
    var strokeWidth = recommended ? 4 : (selected ? 3 : 2);

    return new ol.style.Style({
        image: new ol.style.Circle({
            radius: radius,
            fill: new ol.style.Fill({ color: WHU_CAMPUS_DATA.categories[poi.category].color }),
            stroke: new ol.style.Stroke({ color: strokeColor, width: strokeWidth })
        }),
        text: new ol.style.Text({
            text: poi.name,
            offsetY: -18,
            font: selected ? "bold 13px Microsoft YaHei" : "12px Microsoft YaHei",
            fill: new ol.style.Fill({ color: campusApp.currentTheme === "night" ? "#e6f2f1" : "#1d3740" }),
            stroke: new ol.style.Stroke({ color: "rgba(255,255,255,0.92)", width: 3 })
        })
    });
}

function updateMetrics() {
    $("#metric-total").text(campusApp.pois.length);
    $("#metric-categories").text(countObjectKeys(WHU_CAMPUS_DATA.categories));
    $("#metric-routes").text(countCampuses(campusApp.pois));
}

function updateRoadSummary() {
    var summary = $("#road-network-summary");
    var graph = campusApp.roadGraph;
    if (!summary.length) {
        return;
    }

    if (graph && graph.nodeIds.length) {
        summary.html("已加载真实路网 " + campusApp.roadFeatureCount + " 条、图节点 " + graph.nodeIds.length + " 个，推荐结果优先按道路距离计算。");
        return;
    }

    summary.html("当前未检测到路网数据，推荐结果将回退为直线距离。");
}

function getCategoryName(category) {
    return WHU_CAMPUS_DATA.categories[category].name;
}

function getDistance(lon1, lat1, lon2, lat2) {
    var rad = Math.PI / 180;
    var aLat1 = lat1 * rad;
    var aLat2 = lat2 * rad;
    var dLat = (lat2 - lat1) * rad;
    var dLon = (lon2 - lon1) * rad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(aLat1) * Math.cos(aLat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);

    return 6378137 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function countObjectKeys(obj) {
    var count = 0;
    var key;
    for (key in obj) {
        if (obj.hasOwnProperty(key)) {
            count++;
        }
    }
    return count;
}

function countCampuses(arr) {
    var map = {};
    var count = 0;
    var i;

    for (i = 0; i < arr.length; i++) {
        if (arr[i].campus && !map[arr[i].campus]) {
            map[arr[i].campus] = true;
            count++;
        }
    }
    return count;
}

function safeText(value) {
    return value || "未填写";
}

function getRoadStyle(highway) {
    var color = "rgba(58, 92, 108, 0.42)";
    var width = 1.6;

    if (highway === "primary" || highway === "primary_link") {
        color = "rgba(217, 119, 6, 0.62)";
        width = 3.6;
    } else if (highway === "secondary" || highway === "secondary_link") {
        color = "rgba(59, 130, 246, 0.55)";
        width = 3;
    } else if (highway === "tertiary" || highway === "tertiary_link") {
        color = "rgba(20, 106, 99, 0.52)";
        width = 2.6;
    } else if (highway === "residential" || highway === "unclassified" || highway === "service" || highway === "living_street") {
        color = "rgba(71, 85, 105, 0.45)";
        width = 2;
    } else if (highway === "footway" || highway === "path" || highway === "pedestrian" || highway === "steps" || highway === "cycleway" || highway === "track") {
        color = "rgba(15, 118, 110, 0.34)";
        width = 1.4;
    }

    return new ol.style.Style({
        stroke: new ol.style.Stroke({
            color: color,
            width: width
        })
    });
}

function MinHeap() {
    this.items = [];
}

MinHeap.prototype.push = function (nodeId, distance) {
    this.items.push({ nodeId: nodeId, distance: distance });
    this.bubbleUp(this.items.length - 1);
};

MinHeap.prototype.pop = function () {
    if (!this.items.length) {
        return null;
    }

    var top = this.items[0];
    var last = this.items.pop();
    if (this.items.length) {
        this.items[0] = last;
        this.bubbleDown(0);
    }
    return top;
};

MinHeap.prototype.isEmpty = function () {
    return this.items.length === 0;
};

MinHeap.prototype.bubbleUp = function (index) {
    while (index > 0) {
        var parentIndex = Math.floor((index - 1) / 2);
        if (this.items[parentIndex].distance <= this.items[index].distance) {
            break;
        }
        this.swap(parentIndex, index);
        index = parentIndex;
    }
};

MinHeap.prototype.bubbleDown = function (index) {
    var length = this.items.length;

    while (true) {
        var left = index * 2 + 1;
        var right = index * 2 + 2;
        var smallest = index;

        if (left < length && this.items[left].distance < this.items[smallest].distance) {
            smallest = left;
        }
        if (right < length && this.items[right].distance < this.items[smallest].distance) {
            smallest = right;
        }
        if (smallest === index) {
            break;
        }

        this.swap(index, smallest);
        index = smallest;
    }
};

MinHeap.prototype.swap = function (a, b) {
    var temp = this.items[a];
    this.items[a] = this.items[b];
    this.items[b] = temp;
};
