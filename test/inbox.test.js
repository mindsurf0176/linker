import test from "node:test";
import assert from "node:assert/strict";
import { inboxItems } from "../public/inbox.js";
import { orcaStatus } from "../src/orca-status.js";

const project={id:1,name:"Linker"};
const other={id:2,name:"Other"};
const source={project,tasks:[],proposals:[]};

test("inbox prioritizes actionable items across linked projects",()=>{
  const agents=["working","done","blocked","waiting"].map(state=>({project:2,state}));
  agents.push({project:1,state:"done",read:true},{project:9,state:"waiting"});
  const folders=[0,3].map(count=>({project,data:{git:{state:"ready",count}}}));
  const rows=inboxItems([source,{...source,project:other}],agents,folders,1);
  assert.deepEqual(rows.map(i=>i.group),["waiting","blocked","done","git","read"]);
  assert.equal(rows[0].project,other);
  assert.equal(rows[3].count,3);
});

test("inbox routes pending reviews, incoming requests and blocked tasks to their records",()=>{
  const entries=[1,2,3].map(id=>({id,handoff:{next_account_id:id===3?2:1}}));
  const rows=inboxItems([{...source,
    tasks:[{id:7,status:"blocked",entries},{status:"done",entries:[],source_handoff_id:1},
      {status:"cancelled",entries:[],source_handoff_id:2}],
    requests:[{id:4,status:"pending",recipient_account_id:1},{id:5,status:"pending",recipient_account_id:2}],
    proposals:[{id:6,status:"pending"},{id:8,status:"approved"}]
  }],[],[],1);
  assert.deepEqual(rows.map(i=>i.target),["project-task-7","handoff-2","work-request-4","project-proposal-6"]);
});

test("Orca result receipts survive refresh, isolate sessions and expire on the next turn",async()=>{
  const folders=[{id:1,path:process.cwd()}];
  async function receipt(override={}) {
    const agent={state:"done",worktreeId:"repo::"+process.cwd(),hostId:"local",kind:"chat",
      orcaSessionId:"private",updatedAt:100,...override};
    const data=await orcaStatus(folders,async()=>({ok:true,result:{agents:[agent]}}));
    return data.agents[0].receipt;
  }
  const id=await receipt();
  assert.match(id,/^[0-9a-f]{64}$/);
  assert.equal(id,await receipt({title:"renamed"}));
  assert.notEqual(id,await receipt({orcaSessionId:"other"}));
  assert.notEqual(id,await receipt({updatedAt:101}));
  assert.equal(await receipt({state:"waiting"}),undefined);
});
