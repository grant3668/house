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

  // POST /api/user/expectations - 保存用户期望数据
  if (path === '/api/user/expectations' && method === 'POST') {
    const data = await request.json();
    const { userId, familyMembers, desiredArea, desiredRooms, downPayment, loanYears, totalBudget } = data;

    const result = await env.DB.prepare(`
      INSERT INTO user_expectations (user_id, family_members, desired_area, desired_rooms, down_payment, loan_years, total_budget, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(user_id) DO UPDATE SET
        family_members = excluded.family_members,
        desired_area = excluded.desired_area,
        desired_rooms = excluded.desired_rooms,
        down_payment = excluded.down_payment,
        loan_years = excluded.loan_years,
        total_budget = excluded.total_budget,
        updated_at = datetime('now')
    `).bind(userId, familyMembers || null, desiredArea || null, desiredRooms || null, downPayment || null, loanYears || null, totalBudget || null).run();

    return new Response(JSON.stringify({ success: true, result }), { headers });
  }

  // GET /api/user/expectations/:userId - 获取用户期望数据
  if (path.match(/^\/api\/user\/expectations\/[^\/]+$/) && method === 'GET') {
    const userId = path.split('/')[4];
    const expectations = await env.DB.prepare(
      'SELECT * FROM user_expectations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1'
    ).bind(userId).first();

    return new Response(JSON.stringify(expectations || {}), { headers });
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

        /* 时间线样式 */
        .timeline-container {
            position: relative;
            padding: 40px 20px;
        }

        .phase-timeline {
            position: relative;
            margin-bottom: 60px;
        }

        .phase-header-timeline {
            display: flex;
            align-items: center;
            margin-bottom: 30px;
            gap: 20px;
            position: sticky;
            top: 0;
            background: white;
            padding: 15px 20px;
            margin: -15px -20px 30px -20px;
            border-radius: 10px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.1);
            z-index: 10;
            transition: box-shadow 0.3s;
        }

        .phase-header-timeline.stuck {
            box-shadow: 0 4px 16px rgba(0,0,0,0.2);
        }

        .phase-badge {
            width: 60px;
            height: 60px;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 1.5em;
            font-weight: bold;
            color: white;
            box-shadow: 0 4px 12px rgba(0,0,0,0.2);
            flex-shrink: 0;
        }

        .phase-info {
            flex: 1;
        }

        .phase-name {
            font-size: 1.8em;
            font-weight: bold;
            margin-bottom: 5px;
        }

        .phase-desc {
            color: #666;
            font-size: 1em;
        }

        .steps-timeline {
            position: relative;
            padding-left: 50px;
        }

        .timeline-line {
            position: absolute;
            left: 0;
            top: 0;
            bottom: 0;
            width: 6px;
            border-radius: 3px;
        }

        .step-node {
            position: relative;
            margin-bottom: 40px;
            padding-left: 30px;
        }

        .step-dot {
            position: absolute;
            left: -27px;
            top: 8px;
            width: 20px;
            height: 20px;
            border-radius: 50%;
            background: white;
            border: 4px solid;
            box-shadow: 0 2px 8px rgba(0,0,0,0.15);
            z-index: 2;
        }

        .step-content {
            background: white;
            padding: 20px;
            border-radius: 10px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.1);
            transition: transform 0.3s, box-shadow 0.3s;
        }

        .step-content:hover {
            transform: translateX(5px);
            box-shadow: 0 4px 16px rgba(0,0,0,0.15);
        }

        .step-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 10px;
            flex-wrap: wrap;
            gap: 10px;
        }

        .step-title {
            font-size: 1.2em;
            font-weight: bold;
            color: #333;
        }

        .step-duration {
            background: #e0e7ff;
            color: #4c51bf;
            padding: 5px 15px;
            border-radius: 20px;
            font-size: 0.9em;
            white-space: nowrap;
        }

        .step-description {
            color: #666;
            margin-bottom: 15px;
            line-height: 1.6;
        }

        .costs-section {
            margin-top: 15px;
            padding-top: 15px;
            border-top: 1px solid #e0e0e0;
        }

        .costs-title {
            font-weight: bold;
            color: #e53e3e;
            margin-bottom: 10px;
            font-size: 1em;
        }

        .cost-items {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
            gap: 10px;
        }

        .cost-item {
            background: #fafafa;
            padding: 12px;
            border-radius: 6px;
            border-left: 3px solid #e53e3e;
        }

        .cost-name {
            font-weight: 600;
            color: #333;
            margin-bottom: 5px;
            font-size: 0.95em;
        }

        .cost-amount {
            color: #e53e3e;
            font-weight: bold;
            font-size: 1.05em;
            margin: 5px 0;
        }

        .cost-notes {
            font-size: 0.85em;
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

        /* 6个阶段的颜色 */
        .phase-0 .phase-badge { background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); }
        .phase-0 .timeline-line { background: linear-gradient(180deg, #667eea 0%, #764ba2 100%); }
        .phase-0 .step-dot { border-color: #667eea; }
        .phase-0 .phase-name { color: #667eea; }

        .phase-1 .phase-badge { background: linear-gradient(135deg, #f093fb 0%, #f5576c 100%); }
        .phase-1 .timeline-line { background: linear-gradient(180deg, #f093fb 0%, #f5576c 100%); }
        .phase-1 .step-dot { border-color: #f093fb; }
        .phase-1 .phase-name { color: #f093fb; }

        .phase-2 .phase-badge { background: linear-gradient(135deg, #4facfe 0%, #00f2fe 100%); }
        .phase-2 .timeline-line { background: linear-gradient(180deg, #4facfe 0%, #00f2fe 100%); }
        .phase-2 .step-dot { border-color: #4facfe; }
        .phase-2 .phase-name { color: #4facfe; }

        .phase-3 .phase-badge { background: linear-gradient(135deg, #43e97b 0%, #38f9d7 100%); }
        .phase-3 .timeline-line { background: linear-gradient(180deg, #43e97b 0%, #38f9d7 100%); }
        .phase-3 .step-dot { border-color: #43e97b; }
        .phase-3 .phase-name { color: #43e97b; }

        .phase-4 .phase-badge { background: linear-gradient(135deg, #fa709a 0%, #fee140 100%); }
        .phase-4 .timeline-line { background: linear-gradient(180deg, #fa709a 0%, #fee140 100%); }
        .phase-4 .step-dot { border-color: #fa709a; }
        .phase-4 .phase-name { color: #fa709a; }

        .phase-5 .phase-badge { background: linear-gradient(135deg, #30cfd0 0%, #330867 100%); }
        .phase-5 .timeline-line { background: linear-gradient(180deg, #30cfd0 0%, #330867 100%); }
        .phase-5 .step-dot { border-color: #30cfd0; }
        .phase-5 .phase-name { color: #30cfd0; }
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
        /* 表单样式 */
        .form-field {
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .form-field label {
            font-weight: 600;
            color: #333;
            font-size: 0.95em;
        }
        .form-field input {
            padding: 10px 12px;
            border: 2px solid #e0e0e0;
            border-radius: 6px;
            font-size: 16px;
            transition: border-color 0.3s;
        }
        .form-field input:focus {
            outline: none;
            border-color: #667eea;
        }
        .form-field .unit {
            font-size: 0.85em;
            color: #666;
            margin-top: -5px;
        }

        /* 用户期望展示 */
        .user-expectations-display {
            background: linear-gradient(135deg, #667eea15 0%, #764ba215 100%);
            border-left: 4px solid #667eea;
            padding: 15px;
            border-radius: 6px;
            margin-bottom: 15px;
        }
        .expectations-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
            gap: 15px;
            margin-top: 10px;
        }
        .expectation-item {
            display: flex;
            flex-direction: column;
            gap: 3px;
        }
        .expectation-label {
            font-size: 0.85em;
            color: #666;
        }
        .expectation-value {
            font-size: 1.1em;
            font-weight: bold;
            color: #667eea;
        }

        @media (max-width: 768px) {
            h1 {
                font-size: 1.8em;
            }
            .phase-name {
                font-size: 1.3em;
            }
            .phase-badge {
                width: 50px;
                height: 50px;
                font-size: 1.2em;
            }
            .steps-timeline {
                padding-left: 35px;
            }
            .timeline-line {
                left: 0;
                width: 4px;
            }
            .step-dot {
                left: -20px;
                width: 16px;
                height: 16px;
                border: 3px solid;
            }
            .step-node {
                padding-left: 20px;
            }
            .cost-items {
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

        <!-- 用户期望数据输入表单 -->
        <div id="user-expectations-form" style="background: white; padding: 25px; border-radius: 10px; box-shadow: 0 2px 8px rgba(0,0,0,0.1); margin-bottom: 30px;">
            <h2 style="color: #667eea; margin-bottom: 20px; font-size: 1.5em;">📝 购房期望设定</h2>
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 20px;">
                <div class="form-field">
                    <label>家庭人数</label>
                    <input type="number" id="family-members" min="1" placeholder="例如: 4" />
                    <span class="unit">人</span>
                </div>
                <div class="form-field">
                    <label>期望面积</label>
                    <input type="number" id="desired-area" min="0" step="0.1" placeholder="例如: 120" />
                    <span class="unit">㎡</span>
                </div>
                <div class="form-field">
                    <label>期望房间数</label>
                    <input type="number" id="desired-rooms" min="1" placeholder="例如: 4" />
                    <span class="unit">间</span>
                </div>
                <div class="form-field">
                    <label>头金（首付）</label>
                    <input type="number" id="down-payment" min="0" step="10000" placeholder="例如: 10000000" />
                    <span class="unit">円</span>
                </div>
                <div class="form-field">
                    <label>贷款年限</label>
                    <input type="number" id="loan-years" min="0" max="50" placeholder="例如: 35" />
                    <span class="unit">年</span>
                </div>
                <div class="form-field">
                    <label>预算总额</label>
                    <input type="number" id="total-budget" min="0" step="10000" placeholder="例如: 50000000" />
                    <span class="unit">円</span>
                </div>
            </div>
            <div style="margin-top: 20px; display: flex; gap: 10px; justify-content: flex-end;">
                <button onclick="saveUserExpectations()" style="background: #667eea; color: white; border: none; padding: 12px 30px; border-radius: 8px; font-size: 16px; cursor: pointer; transition: all 0.3s;">💾 保存设定</button>
                <button onclick="clearUserExpectations()" style="background: #e0e0e0; color: #333; border: none; padding: 12px 30px; border-radius: 8px; font-size: 16px; cursor: pointer; transition: all 0.3s;">🗑️ 清除</button>
            </div>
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
        let userExpectations = null;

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

        // 保存用户期望数据
        function saveUserExpectations() {
            const expectations = {
                familyMembers: document.getElementById('family-members').value,
                desiredArea: document.getElementById('desired-area').value,
                desiredRooms: document.getElementById('desired-rooms').value,
                downPayment: document.getElementById('down-payment').value,
                loanYears: document.getElementById('loan-years').value,
                totalBudget: document.getElementById('total-budget').value,
                userId: 'user-' + Date.now() // 简单的用户ID生成
            };

            // 保存到localStorage
            localStorage.setItem('userExpectations', JSON.stringify(expectations));
            userExpectations = expectations;

            // 可选：发送到服务器
            fetch('/api/user/expectations', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(expectations)
            }).then(response => {
                if (response.ok) {
                    alert('✅ 购房期望已保存！');
                    // 重新加载显示
                    if (cachedData) {
                        displayOverview(cachedData);
                    }
                }
            }).catch(error => {
                console.log('保存到服务器失败，但已保存到本地', error);
                alert('✅ 购房期望已保存到本地！');
                // 重新加载显示
                if (cachedData) {
                    displayOverview(cachedData);
                }
            });
        }

        // 清除用户期望数据
        function clearUserExpectations() {
            if (confirm('确定要清除所有期望数据吗？')) {
                document.getElementById('family-members').value = '';
                document.getElementById('desired-area').value = '';
                document.getElementById('desired-rooms').value = '';
                document.getElementById('down-payment').value = '';
                document.getElementById('loan-years').value = '';
                document.getElementById('total-budget').value = '';

                localStorage.removeItem('userExpectations');
                userExpectations = null;

                alert('✅ 期望数据已清除！');
                // 重新加载显示
                if (cachedData) {
                    displayOverview(cachedData);
                }
            }
        }

        // 加载用户期望数据
        function loadUserExpectations() {
            const saved = localStorage.getItem('userExpectations');
            if (saved) {
                userExpectations = JSON.parse(saved);
                document.getElementById('family-members').value = userExpectations.familyMembers || '';
                document.getElementById('desired-area').value = userExpectations.desiredArea || '';
                document.getElementById('desired-rooms').value = userExpectations.desiredRooms || '';
                document.getElementById('down-payment').value = userExpectations.downPayment || '';
                document.getElementById('loan-years').value = userExpectations.loanYears || '';
                document.getElementById('total-budget').value = userExpectations.totalBudget || '';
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

        // 显示购房流程 - 时间线样式
        function displayOverview(phases) {
            const container = document.getElementById('phases-container');
            container.innerHTML = '';
            container.className = 'timeline-container';

            phases.forEach((phase, index) => {
                const phaseTimeline = document.createElement('div');
                phaseTimeline.className = \`phase-timeline phase-\${index}\`;

                // 构建步骤时间线
                let stepsHTML = '<div class="steps-timeline">';
                stepsHTML += '<div class="timeline-line"></div>';

                phase.steps.forEach(step => {
                    // 用户期望数据显示
                    let expectationsHTML = '';
                    if (userExpectations) {
                        expectationsHTML = \`
                            <div class="user-expectations-display">
                                <div style="font-weight: bold; color: #667eea; margin-bottom: 8px;">📊 您的购房期望</div>
                                <div class="expectations-grid">
                                    \${userExpectations.familyMembers ? \`
                                        <div class="expectation-item">
                                            <div class="expectation-label">家庭人数</div>
                                            <div class="expectation-value">\${userExpectations.familyMembers} 人</div>
                                        </div>
                                    \` : ''}
                                    \${userExpectations.desiredArea ? \`
                                        <div class="expectation-item">
                                            <div class="expectation-label">期望面积</div>
                                            <div class="expectation-value">\${userExpectations.desiredArea} ㎡</div>
                                        </div>
                                    \` : ''}
                                    \${userExpectations.desiredRooms ? \`
                                        <div class="expectation-item">
                                            <div class="expectation-label">期望房间</div>
                                            <div class="expectation-value">\${userExpectations.desiredRooms} 间</div>
                                        </div>
                                    \` : ''}
                                    \${userExpectations.downPayment ? \`
                                        <div class="expectation-item">
                                            <div class="expectation-label">头金（首付）</div>
                                            <div class="expectation-value">\${formatCurrency(userExpectations.downPayment)}</div>
                                        </div>
                                    \` : ''}
                                    \${userExpectations.loanYears ? \`
                                        <div class="expectation-item">
                                            <div class="expectation-label">贷款年限</div>
                                            <div class="expectation-value">\${userExpectations.loanYears} 年</div>
                                        </div>
                                    \` : ''}
                                    \${userExpectations.totalBudget ? \`
                                        <div class="expectation-item">
                                            <div class="expectation-label">预算总额</div>
                                            <div class="expectation-value">\${formatCurrency(userExpectations.totalBudget)}</div>
                                        </div>
                                    \` : ''}
                                </div>
                            </div>
                        \`;
                    }

                    let costsHTML = '';
                    if (step.costs && step.costs.length > 0) {
                        costsHTML = \`
                            <div class="costs-section">
                                <div class="costs-title">💰 相关费用</div>
                                <div class="cost-items">
                                    \${step.costs.map(cost => \`
                                        <div class="cost-item">
                                            <div class="cost-name">
                                                \${cost.name}
                                                \${cost.is_optional ? '<span class="optional-tag">可选</span>' : ''}
                                            </div>
                                            <div class="cost-amount">
                                                \${formatCurrency(cost.estimated_cost_min)} - \${formatCurrency(cost.estimated_cost_max)}
                                            </div>
                                            \${cost.description ? \`<div class="cost-notes">\${cost.description}</div>\` : ''}
                                            \${cost.notes ? \`<div class="cost-notes">💡 \${cost.notes}</div>\` : ''}
                                        </div>
                                    \`).join('')}
                                </div>
                            </div>
                        \`;
                    }

                    stepsHTML += \`
                        <div class="step-node">
                            <div class="step-dot"></div>
                            <div class="step-content">
                                <div class="step-header">
                                    <div class="step-title">\${step.name}</div>
                                    \${step.estimated_duration ? \`<div class="step-duration">⏱ \${step.estimated_duration}</div>\` : ''}
                                </div>
                                \${expectationsHTML}
                                \${step.description ? \`<div class="step-description">\${step.description}</div>\` : ''}
                                \${costsHTML}
                            </div>
                        </div>
                    \`;
                });

                // 添加阶段级别的费用
                if (phase.phase_costs && phase.phase_costs.length > 0) {
                    let phaseCostsHTML = \`
                        <div class="step-node">
                            <div class="step-dot"></div>
                            <div class="step-content">
                                <div class="costs-section">
                                    <div class="costs-title">💰 本阶段其他费用</div>
                                    <div class="cost-items">
                                        \${phase.phase_costs.map(cost => \`
                                            <div class="cost-item">
                                                <div class="cost-name">
                                                    \${cost.name}
                                                    \${cost.is_optional ? '<span class="optional-tag">可选</span>' : ''}
                                                </div>
                                                <div class="cost-amount">
                                                    \${formatCurrency(cost.estimated_cost_min)} - \${formatCurrency(cost.estimated_cost_max)}
                                                </div>
                                                \${cost.description ? \`<div class="cost-notes">\${cost.description}</div>\` : ''}
                                                \${cost.notes ? \`<div class="cost-notes">💡 \${cost.notes}</div>\` : ''}
                                            </div>
                                        \`).join('')}
                                    </div>
                                </div>
                            </div>
                        </div>
                    \`;
                    stepsHTML += phaseCostsHTML;
                }

                stepsHTML += '</div>';

                phaseTimeline.innerHTML = \`
                    <div class="phase-header-timeline">
                        <div class="phase-badge">\${index + 1}</div>
                        <div class="phase-info">
                            <div class="phase-name">\${phase.name}</div>
                            <div class="phase-desc">\${phase.description}</div>
                        </div>
                    </div>
                    \${stepsHTML}
                \`;

                container.appendChild(phaseTimeline);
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
        loadUserExpectations();
        loadOverview();
    </script>
</body>
</html>`;

  return new Response(html, {
    headers: { ...corsHeaders, 'Content-Type': 'text/html;charset=UTF-8' },
  });
}
