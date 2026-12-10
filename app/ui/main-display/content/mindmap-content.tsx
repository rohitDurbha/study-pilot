'use client';

import React, { useEffect, useState, useCallback } from 'react';
import ReactFlow, {
  ReactFlowProvider,
  Controls,
  Background,
  Node,
  Edge,
  useNodesState,
  useEdgesState,
} from 'reactflow';
import MathText from '../../math-text';
import dagre from 'dagre';
import 'reactflow/dist/style.css';
import type { MindmapData, MindmapNode } from '@/app/lib/api-types';

interface MindmapContentProps {
  data: MindmapData;
}

let nodeCounter = 0;

// Root in ink, first branches in sky, deeper ideas on soft fills, so the
// eye reads the map from the middle outwards.
const colors = [
  { bg: 'var(--ink)', border: 'var(--ink)', text: 'var(--paper)' },
  { bg: 'var(--sky)', border: 'var(--sky)', text: '#ffffff' },
  { bg: 'var(--sky-soft)', border: 'var(--sky)', text: 'var(--ink)' },
  { bg: 'var(--sun-soft)', border: 'var(--sun)', text: 'var(--ink)' },
  { bg: 'var(--surface)', border: 'var(--line)', text: 'var(--ink)' },
];

function getColor(depth: number) {
  return colors[Math.min(depth, colors.length - 1)];
}

/**
 * If a node has leaf children (no grandchildren), collapse them into
 * a single node with bullet points instead of separate boxes.
 */
function flattenTree(
  node: MindmapNode,
  parentId: string | null,
  nodes: Node[],
  edges: Edge[],
  depth: number = 0
) {
  const id = `node-${nodeCounter++}`;
  const color = getColor(depth);

  // Check if this node's children are all leaves (no grandchildren)
  const children = node.children || [];
  const allChildrenAreLeaves = children.length > 0 &&
    children.every(c => !c.children || c.children.length === 0);

  if (allChildrenAreLeaves && children.length >= 2) {
    // Collapse: show parent title + children as bullet list in one box
    const label = (
      <>
        <MathText>{node.title}</MathText>
        {'\n'}
        {children.map((c, i) => (
          <React.Fragment key={i}>
            {'\n• '}
            <MathText>{c.title}</MathText>
          </React.Fragment>
        ))}
      </>
    );

    nodes.push({
      id,
      data: { label },
      position: { x: 0, y: 0 },
      style: {
        background: color.bg,
        color: color.text,
        border: `2px solid ${color.border}`,
        fontFamily: 'var(--font-brodine)',
        borderRadius: '16px',
        padding: '10px 14px',
        fontSize: '12px',
        fontWeight: '400',
        whiteSpace: 'pre-line',
        textAlign: 'left',
        lineHeight: '1.5',
        maxWidth: '220px',
        boxShadow: 'var(--shadow-soft)',
      },
    });
  } else {
    // Regular node
    const isRoot = depth === 0;
    nodes.push({
      id,
      data: { label: <MathText>{node.title}</MathText> },
      position: { x: 0, y: 0 },
      style: {
        background: color.bg,
        color: color.text,
        border: `2px solid ${color.border}`,
        fontFamily: 'var(--font-brodine)',
        borderRadius: isRoot ? '20px' : '14px',
        padding: isRoot ? '10px 20px' : '6px 14px',
        fontSize: isRoot ? '16px' : '13px',
        fontWeight: '400',
        maxWidth: isRoot ? '260px' : '190px',
        textAlign: 'center',
        boxShadow: 'var(--shadow-soft)',
      },
    });

    // Recurse into children that have their own children
    children.forEach((child) =>
      flattenTree(child, id, nodes, edges, depth + 1)
    );
  }

  if (parentId) {
    edges.push({
      id: `${parentId}-${id}`,
      source: parentId,
      target: id,
      type: 'smoothstep',
      style: { stroke: 'var(--ink-faint)', strokeWidth: 2 },
      animated: false,
    });
  }
}

const nodeWidth = 190;
const nodeHeight = 50;

function applyLayout(nodes: Node[], edges: Edge[]) {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: 'TB', nodesep: 30, ranksep: 60 });

  nodes.forEach((n) =>
    g.setNode(n.id, { width: nodeWidth, height: nodeHeight })
  );
  edges.forEach((e) =>
    g.setEdge(e.source, e.target)
  );

  dagre.layout(g);

  return nodes.map((n) => {
    const pos = g.node(n.id);
    return {
      ...n,
      position: { x: pos.x - nodeWidth / 2, y: pos.y - nodeHeight / 2 },
    };
  });
}

function MindmapFlow({ data }: MindmapContentProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);

  useEffect(() => {
    nodeCounter = 0;
    const n: Node[] = [];
    const e: Edge[] = [];
    flattenTree(data.root, null, n, e);
    setNodes(applyLayout(n, e));
    setEdges(e);
  }, [data]);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      nodesDraggable={true}
      nodesConnectable={false}
      zoomOnScroll
      panOnScroll
      fitView
      fitViewOptions={{ padding: 0.2 }}
      minZoom={0.3}
      maxZoom={1.5}
    >
      <Background color="var(--line)" gap={22} size={1.5} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}

export default function MindmapContent({ data }: MindmapContentProps) {
  if (!data || !data.root?.title) {
    return (
      <p className="mt-20 text-ink-soft">No mind map came back for this section. Try the tab again.</p>
    );
  }

  return (
    <div className="h-[72vh] w-full max-w-5xl overflow-hidden rounded-[1.75rem] border border-line bg-surface shadow-[var(--shadow-soft)]">
      <ReactFlowProvider>
        <MindmapFlow data={data} />
      </ReactFlowProvider>
    </div>
  );
}
