import { randomUUID } from "node:crypto";
import { z } from "zod";

const instruction=z.string().trim().min(1).max(1600).regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\u202a-\u202e\u2066-\u2069]*$/);
// Portable workflows contain instructions only. Never import agents, credentials,
// project paths, claimed execution state, approval decisions, or queue settings.
export const templateSchema=z.strictObject({
  version:z.literal(1),
  name:z.string().trim().min(1).max(80).regex(/^[^\x00-\x1f\u202a-\u202e\u2066-\u2069]*$/),
  steps:z.array(z.strictObject({brief:instruction,approval:z.boolean()})).min(1).max(12)
});

function presets(lang) {
  const tr=(ko,en)=>lang==="en"?en:ko;
  function preset(id,name,...steps) {
    return {id,builtin:true,template:{version:1,name,steps:steps.map(brief=>({
      brief,approval:id==="release" && brief===steps.at(-1)
    }))}};
  }
  return [
    preset("bug",tr("버그 수정","Bug fix"),
      tr("문제를 재현하고 기대한 동작과 실제 결과를 기록하세요.","Reproduce the problem and document expected and actual behavior."),
      tr("재현 사례를 바탕으로 원인과 영향 범위를 확인하세요.","Identify the cause and affected code from the reproduction."),
      tr("기존 변경 사항을 보존하고 문제를 해결하는 최소한의 수정을 적용하세요.","Apply the smallest fix while preserving existing changes."),
      tr("회귀 테스트를 추가하고 관련 테스트 결과를 보고하세요.","Add a regression test, run relevant tests and report results.")),
    preset("feature",tr("신규 기능","New feature"),
      tr("사용 시나리오와 완료 조건을 정리하고 모호한 요구사항을 확인하세요.","Clarify use cases, requirements and acceptance criteria."),
      tr("변경할 구성요소와 예외 처리, 테스트 계획을 설계하세요.","Plan the components, error handling and tests."),
      tr("기존 프로젝트 규칙에 맞춰 구현하고 관련 테스트를 실행하세요.","Implement the feature using project conventions and run tests."),
      tr("완료 조건과 비교해 누락, 회귀 위험, 남은 검증을 정리하세요.","Review against acceptance criteria and flag gaps and regression risks.")),
    preset("refactor",tr("리팩터링","Refactor"),
      tr("기존 동작과 영향 범위를 조사하고 보존할 인터페이스를 명시하세요.","Identify existing behavior, dependencies and interfaces to preserve."),
      tr("외부 동작을 유지하며 중복과 복잡도를 줄이세요.","Reduce duplication and complexity without changing public behavior."),
      tr("회귀 테스트를 실행하고 변경 전후 동작을 비교하세요.","Run regression tests and compare behavior before and after.")),
    preset("release",tr("배포 준비","Release preparation"),
      tr("배포하거나 게시하지 말고 로컬 빌드를 실행하고 산출물을 확인하세요.","Build locally and inspect artifacts without deploying or publishing."),
      tr("배포 없이 테스트와 버전, 변경 이력을 검증하세요.","Verify tests, version and changes without deploying."),
      tr("게시하지 말고 릴리스 노트와 복구 절차 초안을 작성하세요.","Draft release notes and rollback steps without publishing."),
      tr("승인된 릴리스 준비 내역을 최종 점검하세요. 실제 배포, 푸시, 게시는 하지 마세요.","Check release readiness after approval. Do not deploy, push or publish.")),
    preset("review",tr("코드 리뷰","Code review"),
      tr("파일을 수정하지 말고 변경 범위와 의도를 분석하세요.","Analyze the changes and intent without editing files."),
      tr("수정 없이 결함과 위험을 심각도 순으로 파일과 줄 번호와 함께 보고하세요.","Report defects in severity order with file and line references. Do not edit."),
      tr("수정 여부와 테스트 결과를 확인하고 남은 문제를 정리하세요. 파일은 변경하지 마세요.","Verify fixes and tests, reporting outstanding issues without edits."))
  ];
}

export function createTemplates({initial,save}) {
  let library=[];
  for (const row of Array.isArray(initial)?initial.slice(0,40):[]) {
    const parsed=templateSchema.safeParse(row?.template);
    if (parsed.success && z.uuid().safeParse(row.id).success && !library.some(item=>item.id===row.id)) {
      library.push({id:row.id,template:parsed.data});
    }
  }
  let tail=Promise.resolve();
  function command(input) {
    tail=tail.then(async()=>{
      const {action,id,lang}=input || {};
      const list=()=>[...presets(lang),...structuredClone(library)];
      if (action==="list") return {templates:list()};
      if (action==="parse") {
        if (typeof input.json!=="string" || Buffer.byteLength(input.json)>131072) return {error:"invalid"};
        try {return {template:templateSchema.parse(JSON.parse(input.json))};}
        catch {return {error:"invalid"};}
      }
      const next=library.slice();
      const index=library.findIndex(row=>row.id===id);
      if (id!==undefined && index===-1) return {error:"invalid"};
      let selected=id;
      if (action==="save") {
        const parsed=templateSchema.safeParse(input.template);
        if (!parsed.success) return {error:"invalid"};
        if (index<0 && library.length>=40) return {error:"full"};
        selected=id ?? randomUUID();
        next[index<0?library.length:index]={id:selected,template:parsed.data};
      } else if (action==="delete" && index>=0) next.splice(index,1);
      else return {error:"invalid"};
      await save(next);
      library=next;
      return {templates:list(),selected};
    }).catch(()=>({error:"storage"}));
    return tail;
  }
  return {command};
}
