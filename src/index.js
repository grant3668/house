/**
 * 日本购房流程追踪系统 - Cloudflare Worker
 */

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    // CORS headers
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };

    // Handle CORS preflight
    if (method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    try {
      // 路由处理
      if (path === '/' || path === '/index.html') {
        return handleHomePage(env, corsHeaders);
      }

      // API路由
      if (path.startsWith('/api/')) {
        return handleAPI(path, method, request, env, corsHeaders);
      }

      return new Response('Not Found', { status: 404, headers: corsHeaders });
    } catch (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
  },
};

/**
 * 处理API请求
 */
async function handleAPI(path, method, request, env, corsHeaders) {
  const headers = { ...corsHeaders, 'Content-Type': 'application/json' };

  // GET /api/phases - 获取所有阶段
  if (path === '/api/phases' && method === 'GET') {
    const phases = await env.DB.prepare(
      'SELECT * FROM phases ORDER BY order_number'
    ).all();
    return new Response(JSON.stringify(phases.results), { headers });
  }

  // GET /api/phases/:id/steps - 获取指定阶段的步骤
  if (path.match(/^\/api\/phases\/\d+\/steps$/) && method === 'GET') {
    const phaseId = path.split('/')[3];
    const steps = await env.DB.prepare(
      'SELECT * FROM steps WHERE phase_id = ? ORDER BY order_number'
    ).bind(phaseId).all();
    return new Response(JSON.stringify(steps.results), { headers });
  }

  // GET /api/steps/:id/costs - 获取指定步骤的费用
  if (path.match(/^\/api\/steps\/\d+\/costs$/) && method === 'GET') {
    const stepId = path.split('/')[3];
    const costs = await env.DB.prepare(
      'SELECT * FROM cost_items WHERE step_id = ? ORDER BY name'
    ).bind(stepId).all();
    return new Response(JSON.stringify(costs.results), { headers });
  }

  // GET /api/phases/:id/costs - 获取指定阶段的所有费用
  if (path.match(/^\/api\/phases\/\d+\/costs$/) && method === 'GET') {
    const phaseId = path.split('/')[3];
    const costs = await env.DB.prepare(
      'SELECT * FROM cost_items WHERE phase_id = ? OR step_id IN (SELECT id FROM steps WHERE phase_id = ?) ORDER BY name'
    ).bind(phaseId, phaseId).all();
    return new Response(JSON.stringify(costs.results), { headers });
  }

  // GET /api/costs - 获取所有费用项目
  if (path === '/api/costs' && method === 'GET') {
    const costs = await env.DB.prepare(
      'SELECT * FROM cost_items ORDER BY id'
    ).all();
    return new Response(JSON.stringify(costs.results), { headers });
  }

  // GET /api/overview - 获取完整的购房流程概览
  if (path === '/api/overview' && method === 'GET') {
    const phases = await env.DB.prepare(
      'SELECT * FROM phases ORDER BY order_number'
    ).all();

    const overview = await Promise.all(
      phases.results.map(async (phase) => {
        const steps = await env.DB.prepare(
          'SELECT * FROM steps WHERE phase_id = ? ORDER BY order_number'
        ).bind(phase.id).all();

        const stepsWithCosts = await Promise.all(
          steps.results.map(async (step) => {
            const costs = await env.DB.prepare(
              'SELECT * FROM cost_items WHERE step_id = ?'
            ).bind(step.id).all();
            return { ...step, costs: costs.results };
          })
        );

        const phaseCosts = await env.DB.prepare(
          'SELECT * FROM cost_items WHERE phase_id = ? AND step_id IS NULL'
        ).bind(phase.id).all();

        return {
          ...phase,
          steps: stepsWithCosts,
          phase_costs: phaseCosts.results,
        };
      })
    );

    return new Response(JSON.stringify(overview), { headers });
  }

  // GET /api/cost-summary - 获取费用汇总
  if (path === '/api/cost-summary' && method === 'GET') {
    const summary = await env.DB.prepare(`
      SELECT
        p.name as phase_name,
        SUM(c.estimated_cost_min) as min_cost,
        SUM(c.estimated_cost_max) as max_cost,
        COUNT(c.id) as item_count
      FROM phases p
      LEFT JOIN cost_items c ON c.phase_id = p.id OR c.step_id IN (
        SELECT id FROM steps WHERE phase_id = p.id
      )
      GROUP BY p.id, p.name, p.order_number
      ORDER BY p.order_number
    `).all();

    const total = await env.DB.prepare(`
      SELECT
        SUM(estimated_cost_min) as total_min,
        SUM(estimated_cost_max) as total_max,
        COUNT(*) as total_items
      FROM cost_items
    `).first();

    return new Response(JSON.stringify({
      by_phase: summary.results,
      total: total,
    }), { headers });
  }

  // POST /api/user/progress - 更新用户进度
  if (path === '/api/user/progress' && method === 'POST') {
    const data = await request.json();
    const { user_id, step_id, status, actual_cost, notes } = data;

    const result = await env.DB.prepare(`
      INSERT INTO user_progress (user_id, step_id, status, actual_cost, notes, started_at, updated_at)
      VALUES (?, ?, ?, ?, ?, datetime('now'), datetime('now'))
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        actual_cost = excluded.actual_cost,
        notes = excluded.notes,
        updated_at = datetime('now')
    `).bind(user_id, step_id, status, actual_cost || null, notes || null).run();

    return new Response(JSON.stringify({ success: true, result }), { headers });
  }

  // GET /api/user/:userId/progress - 获取用户进度
  if (path.match(/^\/api\/user\/[^\/]+\/progress$/) && method === 'GET') {
    const userId = path.split('/')[3];
    const progress = await env.DB.prepare(`
      SELECT
        up.*,
        s.name as step_name,
        s.phase_id,
        p.name as phase_name
      FROM user_progress up
      JOIN steps s ON up.step_id = s.id
      JOIN phases p ON s.phase_id = p.id
      WHERE up.user_id = ?
      ORDER BY p.order_number, s.order_number
    `).bind(userId).all();

    return new Response(JSON.stringify(progress.results), { headers });
  }

  return new Response(JSON.stringify({ error: 'API endpoint not found' }), {
    status: 404,
    headers,
  });
}

/**
 * 处理首页请求
 */
async function handleHomePage(env, corsHeaders) {
  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>日本新建一户建购房流程追踪系统</title>
    <style>
        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }
        body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
            line-height: 1.6;
            color: #333;
            background: #f5f5f5;
        }
        .container {
            max-width: 1400px;
            margin: 0 auto;
            padding: 20px;
        }
        header {
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white;
            padding: 40px 20px;
            text-align: center;
            border-radius: 10px;
            margin-bottom: 30px;
            box-shadow: 0 4px 6px rgba(0,0,0,0.1);
        }
        h1 {
            font-size: 2.5em;
            margin-bottom: 10px;
        }
        .subtitle {
            font-size: 1.2em;
            opacity: 0.9;
        }
        .tabs {
            display: flex;
            gap: 10px;
            margin-bottom: 20px;
            flex-wrap: wrap;
        }
        .tab {
            padding: 12px 24px;
            background: white;
            border: none;
            border-radius: 8px;
            cursor: pointer;
            font-size: 16px;
            transition: all 0.3s;
            box-shadow: 0 2px 4px rgba(0,0,0,0.1);
        }
        .tab:hover {
            transform: translateY(-2px);
            box-shadow: 0 4px 8px rgba(0,0,0,0.15);
        }
        .tab.active {
            background: #667eea;
            color: white;
        }
        .content {
            display: none;
        }
        .content.active {
            display: block;
        }
        .phase-card {
            background: white;
            border-radius: 10px;
            padding: 25px;
            margin-bottom: 20px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.1);
            transition: transform 0.3s;
        }
        .phase-card:hover {
            transform: translateY(-5px);
            box-shadow: 0 4px 12px rgba(0,0,0,0.15);
        }
        .phase-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 20px;
            padding-bottom: 15px;
            border-bottom: 2px solid #667eea;
        }
        .phase-title {
            font-size: 1.8em;
            color: #667eea;
            font-weight: bold;
        }
        .phase-number {
            background: #667eea;
            color: white;
            width: 40px;
            height: 40px;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            font-weight: bold;
            font-size: 1.2em;
        }
        .step-item {
            background: #f8f9fa;
            padding: 15px;
            margin: 10px 0;
            border-radius: 8px;
            border-left: 4px solid #667eea;
        }
        .step-title {
            font-weight: bold;
            font-size: 1.1em;
            color: #333;
            margin-bottom: 5px;
        }
        .step-duration {
            display: inline-block;
            background: #e0e7ff;
            color: #4c51bf;
            padding: 4px 12px;
            border-radius: 15px;
            font-size: 0.85em;
            margin-left: 10px;
        }
        .cost-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
            gap: 15px;
            margin-top: 15px;
        }
        .cost-item {
            background: white;
            padding: 12px;
            border-radius: 6px;
            border: 1px solid #e0e0e0;
        }
        .cost-name {
            font-weight: bold;
            color: #333;
            margin-bottom: 5px;
        }
        .cost-amount {
            color: #e53e3e;
            font-size: 1.1em;
            font-weight: bold;
            margin: 5px 0;
        }
        .cost-notes {
            font-size: 0.9em;
            color: #666;
            margin-top: 5px;
        }
        .optional-tag {
            display: inline-block;
            background: #fef5e7;
            color: #d68910;
            padding: 2px 8px;
            border-radius: 10px;
            font-size: 0.75em;
            margin-left: 5px;
        }
        .summary-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
            gap: 20px;
            margin-bottom: 30px;
        }
        .summary-card {
            background: white;
            padding: 20px;
            border-radius: 10px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.1);
            text-align: center;
        }
        .summary-label {
            font-size: 0.9em;
            color: #666;
            margin-bottom: 10px;
        }
        .summary-value {
            font-size: 2em;
            font-weight: bold;
            color: #667eea;
        }
        .loading {
            text-align: center;
            padding: 50px;
            font-size: 1.2em;
            color: #666;
        }
        .error {
            background: #fee;
            color: #c33;
            padding: 15px;
            border-radius: 8px;
            margin: 20px 0;
        }
        @media (max-width: 768px) {
            h1 {
                font-size: 1.8em;
            }
            .phase-title {
                font-size: 1.3em;
            }
            .cost-grid {
                grid-template-columns: 1fr;
            }
        }
    </style>
</head>
<body>
    <div class="container">
        <header>
            <h1>🏠 日本新建一户建购房流程追踪系统</h1>
            <p class="subtitle">从看房到入住的完整指南与费用明细</p>
        </header>

        <div class="tabs">
            <button class="tab active" onclick="switchTab('overview')">完整流程</button>
            <button class="tab" onclick="switchTab('summary')">费用汇总</button>
        </div>

        <div id="overview-content" class="content active">
            <div id="phases-container" class="loading">加载中...</div>
        </div>

        <div id="summary-content" class="content">
            <div id="summary-container" class="loading">加载中...</div>
        </div>
    </div>

    <script>
        let cachedData = null;

        // 切换标签页
        function switchTab(tab) {
            document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.content').forEach(c => c.classList.remove('active'));

            event.target.classList.add('active');
            document.getElementById(tab + '-content').classList.add('active');

            if (tab === 'summary' && !document.getElementById('summary-container').querySelector('.summary-grid')) {
                loadSummary();
            }
        }

        // 格式化金额
        function formatCurrency(amount) {
            if (!amount && amount !== 0) return 'N/A';
            return new Intl.NumberFormat('ja-JP', {
                style: 'currency',
                currency: 'JPY',
                minimumFractionDigits: 0
            }).format(amount);
        }

        // 加载购房流程数据
        async function loadOverview() {
            try {
                const response = await fetch('/api/overview');
                const data = await response.json();
                cachedData = data;
                displayOverview(data);
            } catch (error) {
                document.getElementById('phases-container').innerHTML =
                    '<div class="error">加载失败: ' + error.message + '</div>';
            }
        }

        // 显示购房流程
        function displayOverview(phases) {
            const container = document.getElementById('phases-container');
            container.innerHTML = '';

            phases.forEach((phase, index) => {
                const phaseCard = document.createElement('div');
                phaseCard.className = 'phase-card';

                let stepsHTML = phase.steps.map(step => {
                    let costsHTML = '';
                    if (step.costs && step.costs.length > 0) {
                        costsHTML = '<div class="cost-grid">' +
                            step.costs.map(cost => \`
                                <div class="cost-item">
                                    <div class="cost-name">
                                        \${cost.name}
                                        \${cost.is_optional ? '<span class="optional-tag">可选</span>' : ''}
                                    </div>
                                    <div class="cost-amount">
                                        \${formatCurrency(cost.estimated_cost_min)} - \${formatCurrency(cost.estimated_cost_max)}
                                    </div>
                                    \${cost.description ? '<div class="cost-notes">\${cost.description}</div>' : ''}
                                    \${cost.notes ? '<div class="cost-notes">💡 \${cost.notes}</div>' : ''}
                                </div>
                            \`).join('') +
                        '</div>';
                    }

                    return \`
                        <div class="step-item">
                            <div class="step-title">
                                \${step.name}
                                \${step.estimated_duration ? '<span class="step-duration">⏱ \${step.estimated_duration}</span>' : ''}
                            </div>
                            \${step.description ? '<div>\${step.description}</div>' : ''}
                            \${costsHTML}
                        </div>
                    \`;
                }).join('');

                // 添加阶段级别的费用
                if (phase.phase_costs && phase.phase_costs.length > 0) {
                    stepsHTML += '<div class="cost-grid">' +
                        phase.phase_costs.map(cost => \`
                            <div class="cost-item">
                                <div class="cost-name">
                                    \${cost.name}
                                    \${cost.is_optional ? '<span class="optional-tag">可选</span>' : ''}
                                </div>
                                <div class="cost-amount">
                                    \${formatCurrency(cost.estimated_cost_min)} - \${formatCurrency(cost.estimated_cost_max)}
                                </div>
                                \${cost.description ? '<div class="cost-notes">\${cost.description}</div>' : ''}
                                \${cost.notes ? '<div class="cost-notes">💡 \${cost.notes}</div>' : ''}
                            </div>
                        \`).join('') +
                    '</div>';
                }

                phaseCard.innerHTML = \`
                    <div class="phase-header">
                        <div class="phase-title">\${phase.name}</div>
                        <div class="phase-number">\${index + 1}</div>
                    </div>
                    <div>\${phase.description}</div>
                    <div style="margin-top: 20px;">
                        \${stepsHTML}
                    </div>
                \`;

                container.appendChild(phaseCard);
            });
        }

        // 加载费用汇总
        async function loadSummary() {
            try {
                const response = await fetch('/api/cost-summary');
                const data = await response.json();
                displaySummary(data);
            } catch (error) {
                document.getElementById('summary-container').innerHTML =
                    '<div class="error">加载失败: ' + error.message + '</div>';
            }
        }

        // 显示费用汇总
        function displaySummary(data) {
            const container = document.getElementById('summary-container');

            let html = '<div class="summary-grid">';
            html += \`
                <div class="summary-card">
                    <div class="summary-label">最低预算</div>
                    <div class="summary-value">\${formatCurrency(data.total.total_min)}</div>
                </div>
                <div class="summary-card">
                    <div class="summary-label">最高预算</div>
                    <div class="summary-value">\${formatCurrency(data.total.total_max)}</div>
                </div>
                <div class="summary-card">
                    <div class="summary-label">费用项目总数</div>
                    <div class="summary-value">\${data.total.total_items}</div>
                </div>
            \`;
            html += '</div>';

            html += '<h2 style="margin: 30px 0 20px; color: #667eea;">各阶段费用明细</h2>';

            data.by_phase.forEach(phase => {
                html += \`
                    <div class="phase-card">
                        <div class="phase-title">\${phase.phase_name}</div>
                        <div style="margin-top: 15px; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 15px;">
                            <div>
                                <div style="color: #666;">最低费用</div>
                                <div style="font-size: 1.5em; font-weight: bold; color: #e53e3e;">
                                    \${formatCurrency(phase.min_cost)}
                                </div>
                            </div>
                            <div>
                                <div style="color: #666;">最高费用</div>
                                <div style="font-size: 1.5em; font-weight: bold; color: #e53e3e;">
                                    \${formatCurrency(phase.max_cost)}
                                </div>
                            </div>
                            <div>
                                <div style="color: #666;">费用项目</div>
                                <div style="font-size: 1.5em; font-weight: bold; color: #667eea;">
                                    \${phase.item_count} 项
                                </div>
                            </div>
                        </div>
                    </div>
                \`;
            });

            container.innerHTML = html;
        }

        // 页面加载时获取数据
        loadOverview();
    </script>
</body>
</html>`;

  return new Response(html, {
    headers: { ...corsHeaders, 'Content-Type': 'text/html;charset=UTF-8' },
  });
}
