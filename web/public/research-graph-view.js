const el = (tag, cls = '', text) => {
  const node = document.createElement(tag);
  node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};
export function createResearchGraphView(
  host,
  model,
  {
    onSelect = () => {},
    detailsHost,
    label = 'Research evidence graph',
    direction = 'vertical',
    focusZoom = 0.7,
    editable = false,
    onMove = () => {},
    onCreate = () => {},
    onConnect = () => {},
    onEdge = () => {},
    onContext,
    viewport,
    connectMode = false,
    hideEmptyNode = false,
  } = {},
) {
  let alive = true,
    cy,
    dialog,
    placeholder,
    detailsPlaceholder;
  const root = el('section', 'research-visual-graph'),
    controls = el('div', 'research-graph-controls'),
    canvas = el('div', 'research-graph-canvas');
  canvas.setAttribute('aria-label', label);
  canvas.setAttribute('role', 'img');
  if (editable) canvas.tabIndex = 0;
  const picker = el('select');
  picker.setAttribute('aria-label', 'Focus a graph node');
  const start = el('option', '', 'Choose a paper, concept or evidence…');
  start.value = '';
  picker.append(start);
  let similarityEdges = [];
  const similarityList = el('details', 'research-similarity-list');
  similarityList.hidden = true;
  function setSimilarity(edges) {
    similarityEdges = edges.filter(edge => byId.has(edge.source) && byId.has(edge.target)).slice(0, 8);
    root.dataset.similarityLinks = String(similarityEdges.length);
    similarityList.hidden = !similarityEdges.length;
    similarityList.replaceChildren(el('summary', '', `${similarityEdges.length} similarity links · dashed lines`));
    const links = el('div');
    for (const edge of similarityEdges) links.append(action(
      `${byId.get(edge.source).label} ↔ ${byId.get(edge.target).label}: ${edge.relation}`,
      () => onEdge(edge),
    ));
    similarityList.append(links);
    if (cy) {
      cy.edges('[kind="similarity"]').remove();
      cy.add(similarityEdges.map(data => ({ data })));
    }
  }
  const byId = new Map(model.nodes.map((node) => [node.id, node]));
  const action = (text, fn) => {
    const button = el('button', 'button ghost', text);
    button.type = 'button';
    button.addEventListener('click', fn);
    return button;
  };
  function collapse() {
    if (!dialog) return;
    if (detailsPlaceholder) {
      detailsPlaceholder.replaceWith(detailsHost);
      detailsPlaceholder = null;
    }
    placeholder.replaceWith(root);
    placeholder = null;
    dialog.close();
    dialog.remove();
    dialog = null;
    expand.textContent = 'Expand graph';
    expand.setAttribute('aria-label', 'Expand research graph');
    cy?.resize();
    cy?.fit(undefined, 35);
    expand.focus({ preventScroll: true });
  }
  const expand = action('Expand graph', () => {
    if (dialog) return collapse();
    placeholder = document.createComment('research graph');
    root.replaceWith(placeholder);
    dialog = el('dialog', 'research-graph-dialog');
    dialog.setAttribute('aria-label', 'Expanded research graph');
    dialog.append(root);
    if (detailsHost) {
      detailsPlaceholder = document.createComment('graph details');
      detailsHost.replaceWith(detailsPlaceholder);
      root.append(detailsHost);
    }
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      collapse();
    });
    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        collapse();
      }
    });
    document.body.append(dialog);
    dialog.showModal();
    expand.textContent = 'Collapse graph';
    expand.setAttribute('aria-label', 'Collapse expanded research graph');
    cy?.resize();
    cy?.fit(undefined, 35);
  });
  expand.classList.add('research-expand-control');
  expand.setAttribute('aria-label', 'Expand research graph');
  function select(id, center = true, notify = true) {
    const data = byId.get(id);
    if (!data || !alive) return;
    picker.value = id;
    if (cy) {
      cy.elements().removeClass('chosen adjacent');
      const node = cy.getElementById(id);
      node.addClass('chosen');
      node.closedNeighborhood().addClass('adjacent');
      if (center) {
        cy.zoom(Math.max(focusZoom, cy.zoom()));
        cy.center(node);
      }
    }
    if (notify) onSelect(data);
  }
  function setZoom(level) {
    if (!cy) return;
    cy.zoom({
      level: Math.max(cy.minZoom(), Math.min(cy.maxZoom(), level)),
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
    });
  }
  function fitGraph() {
    if (!cy) return;
    cy.fit(undefined, 35);
    // Small maps should stay readable at natural scale, rather than filling the canvas with one node.
    if (editable && cy.zoom() > 1) { cy.zoom(1); cy.center(); }
  }
  const fit = action('Fit graph', fitGraph);
  fit.title = 'Show the whole graph; use 100% to read labels';
  const zoomOut = action('−', () => cy && setZoom(cy.zoom() / 1.25));
  const zoomIn = action('+', () => cy && setZoom(cy.zoom() * 1.25));
  const zoomReset = action('100%', () => setZoom(1));
  for (const [button, name, title] of [
    [zoomOut, 'Zoom research graph out', 'Zoom out'],
    [zoomIn, 'Zoom research graph in', 'Zoom in'],
    [zoomReset, 'Reset research graph zoom to 100%', 'Reset to 100% for readable labels'],
  ]) {
    button.setAttribute('aria-label', name);
    button.title = title;
    button.disabled = true;
  }
  const zoomGroup = el('div', 'research-graph-zoom');
  zoomGroup.setAttribute('role', 'group');
  zoomGroup.setAttribute('aria-label', 'Graph zoom');
  zoomGroup.append(zoomOut, zoomReset, zoomIn);
  const zoomStatus = el('span', 'research-zoom-status');
  zoomStatus.hidden = true;
  function syncZoom() {
    const level = cy.zoom();
    zoomReset.textContent = `${Math.round(level * 100)}%`;
    zoomReset.disabled = false;
    zoomOut.disabled = level <= cy.minZoom() + 0.00001;
    zoomIn.disabled = level >= cy.maxZoom() - 0.00001;
    zoomStatus.dataset.overview = String(level < 0.65);
    zoomStatus.textContent = level < 0.65
      ? 'Overview · Use + or 100% to read labels.'
      : 'Scroll or pinch to zoom · Drag canvas to pan.';
    zoomStatus.hidden = false;
  }
  const back = action(editable ? 'First node' : 'Back to question', () => {
    fitGraph();
    select(byId.has('question') ? 'question' : model.nodes[0]?.id, false);
  });
  for (const node of model.nodes) {
    const option = el('option', '', `${node.type}: ${node.label}`);
    option.value = node.id;
    picker.append(option);
  }
  picker.addEventListener('change', () => select(picker.value));
  const hint = el(
    'p',
    'muted',
    editable
      ? 'Drag nodes to arrange · Connect to link · Right-click, Tab or Ctrl/⌘ Enter to create'
      : 'Tap a node to read evidence. Drag or pinch to explore.',
  );
  const fallback = el('details', 'research-graph-node-list');
  fallback.append(el('summary', '', 'Browse graph nodes as a list'));
  const list = el('div');
  for (const node of model.nodes)
    list.append(action(`${node.type}: ${node.label}`, () => select(node.id)));
  fallback.append(list);
  const tools = el('details', 'research-graph-tools'),
    toolBody = el('div', 'research-graph-tool-body'),
    toolSummary = el('summary', '', 'Controls');
  toolSummary.title = 'Choose a node or return to the start';
  toolBody.append(back, picker);
  tools.append(toolSummary, toolBody);
  controls.append(expand, fit, zoomGroup, tools, zoomStatus);
  tools.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && tools.open) {
      event.preventDefault();
      event.stopPropagation();
      tools.open = false;
      toolSummary.focus();
    }
  });
  picker.addEventListener('change', () => {
    tools.open = false;
  });
  root.append(controls, hint, similarityList, canvas, fallback);
  host.append(root);
  const resize = new ResizeObserver(() => cy?.resize());
  resize.observe(canvas);
  const palette = () => {
    const css = getComputedStyle(document.documentElement);
    return {
      text: css.getPropertyValue('--text').trim(),
      muted: css.getPropertyValue('--text-secondary').trim(),
      surface: css.getPropertyValue('--surface-raised').trim(),
      line: css.getPropertyValue('--border-strong').trim(),
      accent: css.getPropertyValue('--accent').trim(),
    };
  };
  const style = () => {
    const p = palette();
    return [
      {
        selector: 'node',
        style: {
          label: 'data(shortLabel)',
          shape: 'round-rectangle',
          width: direction === 'horizontal' ? 195 : 145,
          height: direction === 'horizontal' ? 78 : 65,
          'background-color': p.surface,
          'border-color': p.line,
          'border-width': 1,
          color: p.text,
          'font-size': 12,
          'text-wrap': 'wrap',
          'text-max-width': direction === 'horizontal' ? 180 : 130,
          'text-valign': 'center',
        },
      },
      {
        selector: 'node[type="question"]',
        style: {
          width: 190,
          height: 80,
          'border-color': p.accent,
          'border-width': 3,
          'font-size': 14,
        },
      },
      {
        selector: 'node[type="concept"], node[type="assessment"]',
        style: { shape: 'ellipse', width: 115, height: 48, 'font-size': 11 },
      },
      {
        selector: 'node[type="evidence"], node[type="source"]',
        style: {
          width: direction === 'horizontal' ? 195 : 115,
          height: direction === 'horizontal' ? 78 : 45,
          color: p.muted,
          'font-size': 11,
        },
      },
      {
        selector: 'node[type="candidate"]',
        style: { 'border-style': 'dashed', 'border-color': p.muted },
      },
      {
        selector: 'node[type="experiment"]',
        style: {
          shape: 'round-rectangle',
          'border-color': '#4e8667',
          'border-width': 3,
        },
      },
      {
        selector: 'node[type="idea"]',
        style: { shape: 'diamond', height: 100, 'border-color': '#b87559', 'border-width': 3 },
      },
      { selector: 'node[type="empty"]', style: { 'border-style': 'dashed', opacity: hideEmptyNode ? 0 : 1 } },
      {
        selector: 'node[type="claim"]',
        style: {
          shape: 'hexagon',
          height: 100,
          'border-color': '#a16f34',
          'border-width': 3,
          'text-max-width': 155,
        },
      },
      {
        selector: 'node[type="motivation"]',
        style: { shape: 'round-tag', 'border-color': '#527e9a', 'border-width': 3 },
      },
      {
        selector: 'node[type="challenge"]',
        style: { shape: 'octagon', height: 100, 'border-color': '#b87559', 'border-width': 3, 'text-max-width': 155 },
      },
      {
        selector: 'node[type="statement"]',
        style: {
          shape: 'rectangle',
          'border-style': 'solid',
          'border-color': p.muted,
          'border-width': 2,
        },
      },
      {
        selector: 'node[type="paper"], node[type="source"]',
        style: {
          shape: 'cut-rectangle',
          'border-color': '#527e9a',
          'border-width': 2,
        },
      },
      {
        selector: 'node[type="note"]',
        style: { shape: 'bottom-round-rectangle', 'border-style': 'dashed' },
      },
      {
        selector: 'node[type="answer"]',
        style: { shape: 'round-rectangle', 'border-width': 3 },
      },
      {
        selector: 'node[position="supports"]',
        style: { 'border-color': '#4e8667', 'border-width': 2 },
      },
      {
        selector: 'node[position="challenges"]',
        style: { 'border-color': '#b87559', 'border-width': 2 },
      },
      {
        selector:
          'node[state="outdated"],node[state="restricted"],node[state="missing-paper"]',
        style: { 'border-style': 'dashed' },
      },
      {
        selector: 'edge',
        style: {
          width: 1.5,
          'line-color': p.line,
          'target-arrow-color': p.line,
          'target-arrow-shape': 'triangle',
          'curve-style': 'bezier',
          label: 'data(relation)',
          'font-size': 10,
          color: p.muted,
          'text-background-color': p.surface,
          'text-background-opacity': 1,
          'text-background-padding': '3px',
        },
      },
      {
        selector: 'edge[kind="citation"]',
        style: {
          'line-style': 'dashed',
          'line-color': p.accent,
          'target-arrow-color': p.accent,
        },
      },
      {
        selector: 'edge[kind="similarity"]',
        style: { 'line-style': 'dashed', 'line-color': p.accent, 'target-arrow-shape': 'none', 'source-arrow-shape': 'none', 'font-size': 10 },
      },
      {
        selector: 'node.chosen',
        style: { 'border-color': p.accent, 'border-width': 4 },
      },
      {
        selector: 'edge.adjacent',
        style: {
          'line-color': p.accent,
          'target-arrow-color': p.accent,
          width: 2.5,
        },
      },
    ];
  };
  const theme = new MutationObserver(() => cy?.style(style()));
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  const ready = (async () => {
    try {
      const { default: cytoscape } = await import(
        '/vendor/cytoscape-3.34.4/cytoscape.esm.min.mjs'
      );
      if (!alive) return;
      const positions = new Map();
      if (direction === 'horizontal') {
        const children = new Map();
        for (const edge of model.edges.filter(
          (edge) => edge.kind !== 'citation',
        )) {
          const list = children.get(edge.source) || [];
          list.push(edge.target);
          children.set(edge.source, list);
        }
        const visited = new Set();
        let row = 0;
        const place = (id, depth) => {
          if (visited.has(id)) return positions.get(id)?.y || 0;
          visited.add(id);
          const next = children.get(id) || [];
          let y;
          if (next.length) {
            const ys = next.map((child) => place(child, depth + 1));
            y = (Math.min(...ys) + Math.max(...ys)) / 2;
          } else y = row++ * 115;
          positions.set(id, { x: depth * 270, y });
          return y;
        };
        place(
          model.nodes.some((node) => node.id === 'question')
            ? 'question'
            : model.nodes[0]?.id,
          0,
        );
        for (const node of model.nodes)
          if (!visited.has(node.id)) place(node.id, 0);
      }
      if (direction === 'horizontal') {
        const occupied = [];
        for (const node of model.nodes)
          if (node.canvasPosition) {
            positions.set(node.id, { ...node.canvasPosition });
            occupied.push(node.canvasPosition);
          }
        for (const node of model.nodes)
          if (!node.canvasPosition) {
            const point = { ...(positions.get(node.id) || { x: 0, y: 0 }) };
            let tries = 0;
            while (
              occupied.some(
                (p) =>
                  Math.abs(p.x - point.x) < 220 &&
                  Math.abs(p.y - point.y) < 105,
              ) &&
              tries++ < 500
            )
              point.y += 115;
            positions.set(node.id, point);
            occupied.push(point);
          }
      }
      cy = cytoscape({
        container: canvas,
        elements: [
          ...model.nodes.map((node) => ({
            data: {
              ...node,
              shortLabel:
                (editable
                  ? ({
                      motivation: 'MOTIVATION',
                      challenge: 'CHALLENGE',
                      question: 'QUESTION',
                      claim: 'CLAIM',
                      statement: 'STATEMENT',
                      experiment:
                        node.experimentStatus === 'planned'
                          ? 'EXPERIMENT PLAN'
                          : 'EXPERIMENT',
                      idea: 'IDEA',
                      note: 'NOTE',
                      answer: 'ANSWER',
                      next: 'NEXT CHECK',
                      paper: 'PAPER',
                      source: 'PAPER SOURCE',
                      evidence: 'EVIDENCE',
                      candidate: 'CANDIDATE',
                      collection: 'SOURCES',
                      empty: 'START HERE',
                    }[node.type] || node.type.toUpperCase()) + '\n'
                  : '') +
                (node.label.length > 80
                  ? node.label.slice(0, 77) + '…'
                  : node.label),
            },
            ...(direction === 'horizontal'
              ? { position: positions.get(node.id) }
              : {}),
          })),
          ...model.edges.map((edge) => ({ data: edge })),
        ],
        style: style(),
        layout: {
          name: direction === 'horizontal' ? 'preset' : 'breadthfirst',
          directed: true,
          roots: model.nodes.some((node) => node.id === 'question')
            ? '#question'
            : undefined,
          spacingFactor: direction === 'horizontal' ? 1 : 1.2,
          padding: 30,
          animate: false,
        },
        autoungrabify: !editable && direction === 'horizontal',
        minZoom: 0.15,
        maxZoom: 2.5,
        wheelSensitivity: 0.2,
        pixelRatio: Math.min(devicePixelRatio || 1, 3),
      });
      cy.on('zoom', syncZoom);
      syncZoom();
      if (editable && !viewport) {
        cy.zoom(Math.min(1, cy.zoom()));
        cy.center();
      }
      if (viewport) {
        cy.zoom(viewport.zoom);
        cy.pan(viewport.pan);
      }
      cy.on('tap', 'node', (event) => select(event.target.id(), false));
      if (editable) {
        if (connectMode) cy.nodes().ungrabify();
        let connectionSource = null;
        cy.on('mousedown touchstart', 'node', (event) => {
          if (connectMode) connectionSource = event.target.id();
        });
        cy.on('mouseup touchend', (event) => {
          if (!connectionSource) return;
          const position = event.position;
          const target =
            event.target === cy
              ? cy
                  .nodes()
                  .filter(
                    (n) =>
                      Math.abs(n.position('x') - position.x) < 100 &&
                      Math.abs(n.position('y') - position.y) < 45,
                  )
                  .first()
              : event.target;
          if (target?.isNode?.() && target.id() !== connectionSource)
            onConnect(connectionSource, target.id());
          connectionSource = null;
        });
        cy.on('dragfree', 'node', (event) =>
          onMove(event.target.id(), event.target.position()),
        );
        cy.on('tap', 'edge', (event) => onEdge(event.target.data()));
        cy.on('cxttap', (event) => {
          if (event.target === cy) onCreate(null, event.position);
          else if (onContext) {
            const rect = canvas.getBoundingClientRect();
            onContext({
              kind: event.target.isNode() ? 'node' : 'edge',
              id: event.target.id(),
              data: event.target.data(),
              clientPosition: {
                x: rect.left + event.renderedPosition.x,
                y: rect.top + event.renderedPosition.y,
              },
            });
          } else if (event.target.isNode()) select(event.target.id(), false);
          else onEdge(event.target.data());
        });
        canvas.addEventListener('contextmenu', (event) =>
          event.preventDefault(),
        );
        canvas.addEventListener('dragover', (event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        });
        canvas.addEventListener('drop', (event) => {
          event.preventDefault();
          const type = event.dataTransfer.getData(
            'application/x-research-node',
          );
          if (
            ![
              'motivation',
              'challenge',
              'question',
              'paper',
              'claim',
              'statement',
              'experiment',
              'idea',
              'note',
              'answer',
              'next',
            ].includes(type)
          )
            return;
          const rect = canvas.getBoundingClientRect(),
            pan = cy.pan(),
            zoom = cy.zoom();
          onCreate(type, {
            x: (event.clientX - rect.left - pan.x) / zoom,
            y: (event.clientY - rect.top - pan.y) / zoom,
          });
        });
      }
      setSimilarity(similarityEdges);
      root.dataset.graphReady = 'true';
    } catch {
      if (alive) {
        canvas.hidden = true;
        fallback.open = true;
        hint.textContent = 'Use the node list to explore this evidence graph.';
      }
    }
  })();
  return {
    select,
    setSimilarity,
    ready,
    resize() { if (alive) cy?.resize(); },
    arrange(positions) {
      if (!cy || !alive) return;
      cy.batch(() => {
        for (const node of cy.nodes())
          if (positions[node.id()]) node.position(positions[node.id()]);
      });
      cy.fit(undefined, 35);
    },
    viewport: () => (cy ? { zoom: cy.zoom(), pan: cy.pan() } : undefined),
    positions: () =>
      cy
        ? cy.nodes().map((n) => ({ id: n.id(), position: { ...n.position() } }))
        : [],
    destroy() {
      alive = false;
      if (dialog) collapse();
      resize.disconnect();
      theme.disconnect();
      cy?.destroy();
      root.remove();
    },
  };
}
