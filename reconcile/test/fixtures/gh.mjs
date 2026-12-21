#!/usr/bin/env node
// Offline GitHub API adapter for rehearse.ts. Only the local, throwaway bare
// repository is a valid remote. Real Git commands move all refs and bytes.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {copyFileSync,existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from "node:fs";
import {basename,join} from "node:path";
const box=process.env.REHEARSAL;
assert.ok(box);
assert.equal(process.env.GITHUB_REPOSITORY,"fixture/catalog");
const git=(...args)=>execFileSync("git",args,{encoding:"utf8"}).trim();
assert.equal(git("remote","get-url","origin"),join(box,"origin.git"));
const args=process.argv.slice(2);
const opt=k=>args[args.indexOf(k)+1];
const [cmd,sub,tag]=args;
const assets=["catalog.json","catalog.json.sha256"];
const directory=join(box,tag??"");
const json=o=>console.log(JSON.stringify(o));
const checked=join(box,"checked");
if(cmd==="api"){
 if(sub.includes("/pulls?"))json([]);
 else if(sub==="--method"){
   assert.ok(args.includes("state=success"));
   writeFileSync(checked,args[3].split("/").at(-1));
 }else if(sub==="--paginate"){
   for(const name of readdirSync(box))if(name.startsWith("data-v")&&existsSync(join(box,name,"public")))console.log(name);
 }else if(sub.includes("/releases/tags/")){
   const published=existsSync(join(box,sub.split("/").at(-1),"public"));
   json({draft:!published,assets:assets.map(name=>({name}))});
 }else assert.fail(sub);
}else if(cmd==="pr"&&sub==="create"){
 assert.equal(opt("--head"),"catalog/confirmed");
 assert.ok(!args.includes("--draft"));
 console.log("https://example.test/fixture/catalog/pull/42");
}else if(cmd==="pr"&&sub==="merge"){
 assert.equal(tag,"42");
 assert.ok(args.includes("--squash"));
 const proposed=git("rev-parse","origin/catalog/confirmed");
 assert.equal(proposed,opt("--match-head-commit"));
 assert.equal(proposed,readFileSync(checked,"utf8"));
 git("checkout","-q","--detach","origin/main");
 git("merge","--squash",proposed);
 git("commit","-qm","Apply the checked proposal");
 assert.equal(git("rev-parse","HEAD^{tree}"),git("rev-parse",`${proposed}^{tree}`));
 git("push","-q","origin","HEAD:refs/heads/main");
}else if(cmd==="release"&&sub==="view"){
 if(!existsSync(directory))process.exit(1);
 json({isDraft:!existsSync(join(directory,"public")),assets:assets.map(name=>({name}))});
}else if(cmd==="release"&&sub==="create"){
 assert.ok(args.includes("--draft"));
 assert.ok(git("ls-remote","origin",`refs/tags/${tag}`).length>0);
 mkdirSync(directory);
 for(const file of args.slice(-2))copyFileSync(file,join(directory,basename(file)));
}else if(cmd==="release"&&sub==="download"){
 for(const name of assets)copyFileSync(join(directory,name),join(opt("--dir"),name));
}else if(cmd==="release"&&sub==="edit"){
 assert.ok(args.includes("--draft=false")&&args.includes("--latest=true"));
 writeFileSync(join(directory,"public"),"verified");
}else assert.fail(`Unexpected gh command ${cmd} ${sub}`);
